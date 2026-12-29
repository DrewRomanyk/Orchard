// Guards rights, tap, data: a flag opens only by its approved schedule, each step once
//! A flag in a file opens by the schedule of its design, through the whole program. A file is the flag,
//! another one has its number, and a small kind says what runs. The test turns the clock.

mod places;
mod program;
mod shop;

use std::{
    fs,
    thread::sleep,
    time::{Duration, Instant},
};

use program::*;
use serde_json::{Value, json};
use shop::*;

#[test]
fn a_flag_opens_by_its_schedule_and_goes_off_when_a_number_turns_bad() {
    let shop = Shop::new();
    let host = shop.host();
    let task = shop.task(&host);
    let before = host.task(&task);
    let missing = &before["rolloutPlans"]["plans"][0]["missing"];
    assert_eq!(missing.as_array().unwrap().len(), 3, "{before}");
    shop.link_all(&host, &task);
    approve(&host, &task);
    let waits = until_state(&host, &task, "waits");
    assert_eq!(waits["share"], "0%", "{waits}");
    shop.passes(2 * DAY, 0.01);
    assert_eq!(shop.flag(), (false, 0), "nothing was merged");

    shop.merged(&task);
    shop.passes(HOUR, 0.01);
    until_share(&shop, &host, &task, 10);
    shop.passes(DAY, 0.01);
    until_share(&shop, &host, &task, 100);
    assert_eq!(waits_for_owner(&host), [""; 0]);

    shop.passes(HOUR, 0.4);
    let asks = until_state(&host, &task, "asks");
    assert!(!shop.flag().0, "it is off");
    let now = text(&asks["now"]);
    assert!(now.contains("was 0.4"), "{asks}");
    assert_eq!(waits_for_owner(&host).len(), 1);
    // It stays off however good it is, until the owner says so.
    shop.passes(3 * DAY, 0.0);
    until_seen(&host, &task, |one| one["asks"] == asks["asks"]);
    assert!(!shop.flag().0);
    taps(&host, &asks, "yes");
    until_share(&shop, &host, &task, 10);
    let opens = rollout(&host, &task);

    // Off is there when the page has its answer.
    let off = taps(&host, &opens, "off");
    assert_eq!(off["rollouts"][0]["state"], "asks", "{off}");
    assert!(!shop.flag().0);
    // An old page still shows it open, and that somebody watches it.
    let path = flag_path(&opens);
    assert_eq!(host.refused(&path, &tap_on(&opens, "leave")).0, 409);
    let left = taps(&host, &off["rollouts"][0], "leave");
    assert_eq!(left["rollouts"][0]["state"], "left");
    assert_eq!(
        shop.moves(),
        ["10.0 did", "100.0 did", "0.0 did", "10.0 did", "0.0 did"]
    );
    host.stop();
}

/// The owner switches on another phase of a design that they approved before. The yes to its flag is for that
/// version of the design, so neither the flag nor what the owner said about it since changes.
#[test]
fn another_choice_of_phases_leaves_the_flag_alone() {
    let shop = Shop::new();
    with_a_rollout(&shop.place);
    let host = shop.host();
    let task = shop.task_of(&host, "own/ship");
    shop.link_all(&host, &task);
    let path = format!("/api/tasks/{task}/approve");
    let chooses = |rollout: bool| {
        let mut body = approval(&host.task(&task));
        body["optional"] = switched(rollout, false);
        body
    };
    let read = read_plans(&host.task(&task));
    let mut first = chooses(false);
    first["rollouts"] = read.clone();
    let first = host.tap(&path, &first)["rollouts"][0].clone();
    let paused = taps(&host, &first, "pause")["rollouts"][0].clone();
    let again = host.tap(&path, &chooses(true));
    assert_eq!(again["rolloutPlans"], Value::Null, "it asks for nothing");
    let still = &again["rollouts"][0];
    assert_eq!(
        [&still["id"], &still["paused"], &still["shown"]],
        [&first["id"], &json!(true), &paused["shown"]],
        "the pause stays, and what was read of it still counts: {still:#}"
    );
    taps(&host, still, "go_on");

    shop.merged(&task);
    shop.passes(HOUR, 0.01);
    until_share(&shop, &host, &task, 10);
    host.tap(&path, &chooses(false));
    let open = until_share(&shop, &host, &task, 10);
    assert_eq!(open["id"], first["id"], "it goes on where it was");
    assert_eq!(shop.moves(), ["10.0 did"]);

    // The owner takes the yes back. A page from before cannot bring it again with another choice.
    let left = taps(&host, &open, "leave");
    assert_eq!(left["rollouts"][0]["state"], "left");
    let mut late = chooses(true);
    late["rollouts"] = read_plans(&host.task(&task));
    let (status, why) = host.refused(&path, &late);
    assert_eq!(status, 409, "{why}");
    let after = host.tap(&path, &chooses(true));
    assert_eq!(after["rollouts"][0]["state"], "left");
    let mut yes = json!({ "publication": after["design"]["publication"]["number"], "revision": 1 });
    yes["rollouts"] = read_plans(&after);
    let task = host.tap(&format!("/api/tasks/{task}/rollouts"), &yes);
    let [old, new] = [&task["rollouts"][0], &task["rollouts"][1]];
    assert_eq!([&old["id"], &old["state"]], [&first["id"], &json!("left")]);
    assert_eq!(new["can"][0], "pause", "a right of its own: {new:#}");
    host.stop();
}

/// Wherever Orchard dies, the flag is written once for each step.
#[test]
fn a_stop_at_any_point_writes_a_step_once() {
    for point in ["read for a flag", "a flag moves", "a kind did it"] {
        let shop = Shop::new();
        let host = shop.host();
        let task = shop.task(&host);
        shop.link_all(&host, &task);
        approve(&host, &task);
        until_state(&host, &task, "waits");
        host.stop();
        shop.merged(&task);
        shop.passes(HOUR, 0.01);

        Orchard::dies(&shop.place, &[OFTEN, ("ORCHARD_DIE_AT", point)]);
        let wrote = shop.flag() == (true, 10);
        assert_eq!(wrote, point == "a kind did it", "{point}");
        // What did not happen is tried again after a pause.
        shop.passes(5 * MINUTE, 0.01);
        let host = shop.host();
        // It is known for sure that nothing was written, or that it was, so it asks nobody.
        until_share(&shop, &host, &task, 10);
        let did = shop.moves();
        let did = did.iter().filter(|one| one.ends_with("did"));
        assert_eq!(did.count(), 1, "{point}: {:?}", shop.moves());
        host.stop();
    }
}

/// It stops right after it opened the flag, and what people meet then is bad.
#[test]
fn a_limit_that_was_crossed_while_orchard_was_away_turns_the_flag_off() {
    let shop = Shop::new();
    let host = shop.host();
    let task = shop.task(&host);
    shop.link_all(&host, &task);
    approve(&host, &task);
    until_state(&host, &task, "waits");
    host.stop();
    shop.merged(&task);
    shop.passes(HOUR, 0.01);
    Orchard::dies(&shop.place, &[OFTEN, ("ORCHARD_DIE_AT", "a kind did it")]);
    assert_eq!(shop.flag(), (true, 10));

    shop.passes(HOUR, 0.4);
    let host = shop.host();
    let asks = until_state(&host, &task, "asks");
    assert!(text(&asks["now"]).contains("was 0.4"), "{asks}");
    assert!(!shop.flag().0, "it is off");
    host.stop();
}

/// Orchard gave it to nobody yet, and somebody else did. A crossed limit is one all the same.
#[test]
fn a_flag_that_somebody_opened_before_its_first_step_is_watched_too() {
    let shop = Shop::new();
    let host = shop.host();
    let task = shop.task(&host);
    shop.link_all(&host, &task);
    approve(&host, &task);
    until_state(&host, &task, "waits");
    let file = shop.path("flags.json");
    let by_hand = fs::read_to_string(&file).unwrap();
    let by_hand: String = by_hand.split_whitespace().collect();
    let by_hand = by_hand
        .replace("DISABLED", "ENABLED")
        .replace("\"new\",0", "\"new\",20")
        .replace("\"classic\",100", "\"classic\",80");
    fs::write(&file, by_hand).unwrap();
    assert_eq!(shop.flag(), (true, 20));
    shop.passes(HOUR, 0.4);
    let asks = until_state(&host, &task, "asks");
    assert!(text(&asks["now"]).contains("was 0.4"), "{asks}");
    assert!(!shop.flag().0, "it is off");
    assert_eq!(shop.moves(), ["0.0 did"]);
    host.stop();
}

/// The flag is often made only by the change itself. So the yes for it can come after the design.
#[test]
fn the_yes_for_a_flag_can_come_later_and_hands_move_it_too() {
    let shop = Shop::new();
    let host = shop.host();
    let task = shop.task(&host);
    let mut body = approval(&host.task(&task));
    host.tap(&format!("/api/tasks/{task}/approve"), &body);
    shop.link_all(&host, &task);
    shop.merged(&task);

    let shown = host.task(&task);
    body = json!({ "publication": 1, "revision": 1, "rollouts": [{ "says": "Orchard moves something.", "shown": "k1 k2" }] });
    let to = format!("/api/tasks/{task}/rollouts");
    assert_eq!(host.refused(&to, &body).0, 409, "nobody read that");
    body["rollouts"] = read_plans(&shown);
    let says = text(&body["rollouts"][0]["says"]).to_owned();
    assert!(says.contains("is merged already"), "{says}");
    let mut other = body.clone();
    other["rollouts"][0]["shown"] = "what its kind did before".into();
    assert_eq!(
        host.refused(&to, &other).0,
        409,
        "its kind does something else"
    );
    host.tap(&to, &body);
    until_share(&shop, &host, &task, 10);

    let file = shop.path("flags.json");
    let by_hand = fs::read_to_string(&file).unwrap();
    let by_hand: String = by_hand.split_whitespace().collect();
    let by_hand = by_hand
        .replace("\"new\",10", "\"new\",60")
        .replace("\"classic\",90", "\"classic\",40");
    fs::write(&file, by_hand).unwrap();
    shop.passes(DAY, 0.01);
    let asks = until_state(&host, &task, "asks");
    assert!(text(&asks["now"]).contains("60%"), "{asks}");
    assert_eq!(shop.flag(), (true, 60));
    taps(&host, &asks, "yes");
    until_state(&host, &task, "opens");
    shop.passes(DAY, 0.01);
    until_share(&shop, &host, &task, 100);
    host.stop();
}

/// As in most projects, both flags stand in one file. An open page shows the one that nobody touched.
#[test]
fn a_tap_on_one_flag_counts_after_orchard_moved_the_other_one_in_the_file() {
    let shop = Shop::new();
    let host = shop.host();
    let task = shop.task(&host);
    shop.link_all(&host, &task);
    let banner = shop.link(&host, FLAG, "flags.json#banner", &task);
    let page = |id: &str| host.get(&format!("/api/artifacts/{id}"));
    let looks = |id: &str| host.tap(&format!("/api/artifacts/{id}/look"), &json!({}));
    let shown = host.get("/api/kinds")["attached"].clone();
    let mut shown = shown.as_array().unwrap().iter();
    let shown = &shown.find(|kind| kind["id"] == FLAG).unwrap()["shown"];
    let switch = |page: &Value, to: &str| {
        json!({ "action": "switch", "version": page["version"], "reading": page["reading"],
            "shown": shown, "input": [{ "name": "state", "value": to }] })
    };
    let act = |id: &str| format!("/api/artifacts/{id}/act");
    approve(&host, &task);
    let waits = until_state(&host, &task, "waits");
    let menu = text(&waits["artifactId"]);
    let (old_banner, old_menu) = (page(&banner), page(menu));

    shop.merged(&task);
    shop.passes(HOUR, 0.01);
    until_share(&shop, &host, &task, 10);
    looks(&banner);
    let done = host.tap(&act(&banner), &switch(&old_banner, "on"));
    assert_eq!(done["state"], "did", "{done}");
    let file = || fs::read_to_string(shop.path("flags.json")).unwrap();
    let all: Value = serde_json::from_str(&file()).unwrap();
    assert_eq!(all["flags"]["banner"]["state"], "ENABLED", "{all}");
    assert_eq!(shop.flag(), (true, 10));

    // The one that moved is another one now, and so is one that somebody changed by hand.
    assert_eq!(
        host.refused(&act(menu), &switch(&old_menu, "off")).0,
        409,
        "it opened"
    );
    let old_banner = page(&banner);
    fs::write(
        shop.path("flags.json"),
        file().replace(r#""a":1"#, r#""a":2"#),
    )
    .unwrap();
    let done = host.tap(&act(&banner), &switch(&old_banner, "off"));
    assert_eq!(done["state"], "refused", "{done}");
    // The schedule goes on, whatever happens beside it.
    shop.passes(DAY, 0.01);
    until_share(&shop, &host, &task, 100);
    host.stop();
}

/// An approval of the next design answers nothing for the flag, and says so before the tap.
#[test]
fn what_holds_a_flag_holds_it_after_the_next_approval_too() {
    let shop = Shop::new();
    let host = shop.host();
    let task = shop.task(&host);
    shop.link_all(&host, &task);
    approve(&host, &task);
    shop.merged(&task);
    shop.passes(HOUR, 0.01);
    until_share(&shop, &host, &task, 10);
    let revise = |after: i64, steps: &str| {
        let text = shop.design().replace("100% for 24 hours", steps);
        let new = json!({ "after": after, "text": text });
        host.tap(&format!("/api/tasks/{task}/design"), &new)
    };
    let says = |task: &Value| text(&task["rolloutPlans"]["plans"][0]["says"]).to_owned();

    // The page is open while the owner pauses the flag in another tab.
    let old = revise(1, "50% for 24 hours, 100% for 24 hours");
    assert!(!says(&old).contains("stays"), "{old}");
    taps(&host, &rollout(&host, &task), "pause");
    let mut body = approval(&old);
    body["rollouts"] = read_plans(&old);
    let path = format!("/api/tasks/{task}/approve");
    assert_eq!(host.refused(&path, &body).0, 409);
    let shown = host.task(&task);
    assert_eq!(shown["design"]["publication"]["number"], 1, "{shown}");
    let stays = "This flag stays paused. You let it go on yourself.";
    assert!(says(&shown).contains(stays), "{shown}");
    // Whoever made up a page that only leaves out what was there before gets nothing either.
    let mut body = approval(&shown);
    body["rollouts"] = read_plans(&shown);
    body["rollouts"][0]
        .as_object_mut()
        .unwrap()
        .remove("before");
    assert_eq!(host.refused(&path, &body).0, 409);
    approve(&host, &task);
    shop.passes(3 * DAY, 0.01);
    until_seen(&host, &task, |one| {
        one["state"] == "stands" && text(&one["now"]).starts_with("You paused it.")
    });
    assert_eq!(shop.flag(), (true, 10));
    assert_eq!(waits_for_owner(&host), [""; 0]);
    taps(&host, &rollout(&host, &task), "go_on");
    until_share(&shop, &host, &task, 10);
    shop.passes(DAY, 0.01);
    until_share(&shop, &host, &task, 50);

    // Off is off for the next design as well, and it asks once.
    taps(&host, &rollout(&host, &task), "off");
    let next = revise(2, "100% for 12 hours");
    let stays = "This flag is off and stays off until you let it begin again.";
    assert!(says(&next).contains(stays), "{next}");
    approve(&host, &task);
    let asks = until_state(&host, &task, "asks");
    assert_eq!(asks["asks"]["yes"], "Begin again with 10%", "{asks}");
    shop.passes(3 * DAY, 0.01);
    until_seen(&host, &task, |one| one["asks"] == asks["asks"]);
    assert_eq!(waits_for_owner(&host).len(), 1);
    assert!(!shop.flag().0);
    taps(&host, &asks, "yes");
    until_share(&shop, &host, &task, 10);
    assert_eq!(
        shop.moves(),
        ["10.0 did", "50.0 did", "0.0 did", "10.0 did"]
    );
    host.stop();
}

/// The task comes back, and its flag is as off as the owner left it.
#[test]
fn a_flag_that_is_off_stays_off_when_its_task_is_taken_up_again() {
    let shop = Shop::new();
    let host = shop.host();
    let task = shop.task(&host);
    shop.link_all(&host, &task);
    approve(&host, &task);
    shop.merged(&task);
    shop.passes(HOUR, 0.01);
    until_share(&shop, &host, &task, 10);
    taps(&host, &rollout(&host, &task), "off");
    let shown = host.task(&task);
    let drop = dropping(&shown);
    host.tap(&format!("/api/tasks/{task}/drop"), &drop);
    let mut body = json!({ "publication": 1 });
    if let Some(id) = drop.get("resultId") {
        body["resultId"] = id.clone();
    }
    host.tap(&format!("/api/tasks/{task}/take-up"), &body);

    let shown = host.task(&task);
    let says = text(&shown["rolloutPlans"]["plans"][0]["says"]);
    assert!(says.contains("This flag is off and stays off"), "{says}");
    let body = json!({ "publication": 1, "revision": 1, "rollouts": read_plans(&shown) });
    let given = host.tap(&format!("/api/tasks/{task}/rollouts"), &body);
    let all = given["rollouts"].as_array().unwrap();
    let id = all.last().unwrap()["id"].clone();
    let end = Instant::now() + Duration::from_secs(60);
    loop {
        let shown = host.task(&task);
        let mut all = shown["rollouts"].as_array().unwrap().iter();
        let one = all.find(|one| one["id"] == id).unwrap();
        if one["asks"]["yes"] == "Begin again with 10%" {
            break;
        }
        assert!(Instant::now() < end, "it stays so: {one}");
        sleep(Duration::from_millis(50));
    }
    assert_eq!(waits_for_owner(&host).len(), 1);
    assert_eq!(shop.moves(), ["10.0 did", "0.0 did"]);
    assert!(!shop.flag().0);
    host.stop();
}
