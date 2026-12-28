//! A flag in a file opens by the schedule of its design, through the whole program. A file is the flag,
//! another one has its number, and a small kind says what runs. The test turns the clock.

mod places;
mod program;

use std::{
    fmt::Write,
    fs,
    path::PathBuf,
    thread::sleep,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use orchard_core::moment::moment;
use places::*;
use program::*;
use serde_json::{Value, json};

const FLAG: &str = "orchard/flag-file";
const NUMBER: &str = "orchard/number-file";
const MINUTE: i64 = 60_000;
const HOUR: i64 = 60 * MINUTE;
const DAY: i64 = 24 * HOUR;
const OFTEN: (&str, &str) = ("ORCHARD_LIMITS", "look around=200");
/// How often the made-up shop writes its number down.
const APART: i64 = 5 * MINUTE;

/// The shop outside of Orchard, and the task that brings its new menu.
struct Shop {
    place: Place,
    folder: PathBuf,
}

fn agree(host: &Orchard, kind: &str) {
    let all = host.get("/api/kinds");
    let mut all = all["attached"].as_array().unwrap().iter();
    let shown = all.find(|one| one["id"] == kind).expect("it is there");
    let to = format!("/api/kinds/{}/agree", kind.replace('/', "%2F"));
    host.tap(&to, &json!({ "shown": shown["shown"] }));
}

impl Shop {
    fn new() -> Self {
        let place = Place::new();
        add_places(&place);
        let folder = place.path("").canonicalize().unwrap();
        let shop = Self { place, folder };
        let flags = json!({ "flags": { "menu": {
            "state": "DISABLED", "variants": { "new": true, "classic": false },
            "defaultVariant": "classic",
            "targeting": { "fractional": [{ "var": "targetingKey" }, ["new", 0], ["classic", 100]] },
        }}});
        fs::write(shop.path("flags.json"), flags.to_string()).unwrap();
        fs::write(shop.path("errors.jsonl"), "").unwrap();
        shop.runs(&[]);
        shop
    }

    fn path(&self, name: &str) -> PathBuf {
        self.folder.join(name)
    }

    fn design(&self) -> String {
        let at = |name| self.path(name).display().to_string();
        format!(
            "# A new menu\n\n```rollout\nflag: {}#menu\nwith: variant = new\nneeds: this change\n\
             runs in: {}\nsteps: 10% for 24 hours, 100% for 24 hours\n\
             watch: {}, good up to 0.1, off from 0.2, at least 500\n\
             if a number turns bad: turn it off\noff is enough: yes\n\
             clean up: 14 days after everyone has it\n```\n",
            at("flags.json"),
            at("shop.json"),
            at("errors.jsonl"),
        )
    }

    fn runs(&self, has: &[&str]) {
        let says = json!({ "version": "release 7", "has": has });
        fs::write(self.path("shop.json"), says.to_string()).unwrap();
    }

    fn turned(&self) -> i64 {
        let turned = fs::read_to_string(self.place.scripts().join("clock"));
        turned.map_or(0, |text| text.parse().unwrap())
    }

    fn now(&self) -> i64 {
        let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap();
        i64::try_from(now.as_millis()).unwrap() + self.turned()
    }

    /// Time passes. The shop measures all the while, and this is what it finds.
    fn passes(&self, by: i64, value: f64) {
        let now = self.now();
        let mut lines = fs::read_to_string(self.path("errors.jsonl")).unwrap();
        let mut at = now;
        while at <= now + by {
            let time = moment(at);
            writeln!(lines, r#"{{"time":"{time}","value":{value},"count":120}}"#).unwrap();
            at += APART;
        }
        fs::write(self.path("errors.jsonl"), lines).unwrap();
        let turned = self.turned() + by;
        fs::write(self.place.scripts().join("clock"), turned.to_string()).unwrap();
    }

    /// Whether it is on, and for how many of a hundred.
    fn flag(&self) -> (bool, i64) {
        let all: Value =
            serde_json::from_slice(&fs::read(self.path("flags.json")).unwrap()).unwrap();
        let menu = &all["flags"]["menu"];
        let share = &menu["targeting"]["fractional"][1];
        assert_eq!(share[0], "new", "{all}");
        (menu["state"] == "ENABLED", share[1].as_i64().unwrap())
    }

    fn host(&self) -> Orchard {
        Orchard::start_as(&self.place, Some(OFTEN))
    }

    /// The task with everything that its design names, not approved yet.
    fn task(&self, host: &Orchard) -> String {
        for kind in [FLAG, NUMBER, PLACE] {
            agree(host, kind);
        }
        let project = host.add_project(&self.place);
        let task = json!({
            "title": "A new menu", "outcome": "People see the new menu.", "workflow": BUILD_A_CHANGE,
            "fingerprint": host.fingerprint(BUILD_A_CHANGE), "design": self.design(),
        });
        let task = host.tap(&format!("/api/projects/{project}/tasks"), &task);
        text(&task["id"]).into()
    }

    fn link(&self, host: &Orchard, kind: &str, name: &str, task: &str) -> String {
        let text_of = self.path(name).display().to_string().replace('#', "%23");
        let found = host.get(&format!("/api/artifacts/find?text={text_of}"));
        let one = &found["found"][0];
        assert_eq!(one["kindId"], kind, "{found}");
        let link = json!({ "kindId": kind, "theirs": one["theirs"], "taskId": task,
            "role": "What it needs", "wants": [] });
        text(&host.tap("/api/artifacts", &link)["id"]).into()
    }

    fn link_all(&self, host: &Orchard, task: &str) {
        self.link(host, FLAG, "flags.json#menu", task);
        self.link(host, PLACE, "shop.json", task);
        self.link(host, NUMBER, "errors.jsonl", task);
    }

    /// Its change is merged, and this is the commit of that.
    fn merged(&self, task: &str) {
        self.place.merged(task, "c1");
        self.runs(&["c1"]);
    }

    /// How often anything was asked to move the flag.
    fn moves(&self) -> Vec<String> {
        self.place.rows(
            "SELECT m.becomes||' '||x.state FROM rollout_moves m
            JOIN artifact_actions x ON x.space=m.space AND x.id=m.action ORDER BY m.number",
        )
    }
}

fn read_plans(task: &Value) -> Value {
    let plans = task["rolloutPlans"]["plans"].as_array().unwrap().iter();
    plans
        .map(|plan| {
            assert_eq!(plan["missing"], json!([]), "{plan}");
            json!({ "says": plan["says"], "shown": plan["shown"] })
        })
        .collect()
}

/// The owner approves the design, and that Orchard moves the flag as the page says it.
fn approve(host: &Orchard, task: &str) {
    let shown = host.task(task);
    let mut body = approval(&shown);
    body["rollouts"] = read_plans(&shown);
    host.tap(&format!("/api/tasks/{task}/approve"), &body);
}

fn rollout(host: &Orchard, task: &str) -> Value {
    host.task(task)["rollouts"][0].clone()
}

/// Until the file shows this share, and the page a rollout that goes on.
fn until_share(shop: &Shop, host: &Orchard, task: &str, share: i64) -> Value {
    until_seen(host, task, |one| {
        shop.flag() == (true, share) && one["state"] == "opens"
    })
}

fn until_seen(host: &Orchard, task: &str, wanted: impl Fn(&Value) -> bool) -> Value {
    let end = Instant::now() + Duration::from_secs(60);
    loop {
        let one = rollout(host, task);
        if wanted(&one) {
            return one;
        }
        assert!(Instant::now() < end, "it stays so: {one}");
        sleep(Duration::from_millis(50));
    }
}

fn until_state(host: &Orchard, task: &str, state: &str) -> Value {
    until_seen(host, task, |one| one["state"] == state)
}

fn taps(host: &Orchard, rollout: &Value, does: &str) -> Value {
    let mut body = json!({ "does": does });
    if does == "yes" {
        body["asks"] = rollout["asks"]["id"].clone();
    }
    host.tap(&format!("/api/rollouts/{}", text(&rollout["id"])), &body)
}

fn waits_for_owner(host: &Orchard) -> Vec<String> {
    let inbox = host.get("/api/inbox");
    let all = inbox["items"].as_array().unwrap().iter();
    let all = all.filter(|item| item["kind"] == "rollout");
    all.map(|item| text(&item["detail"]).to_owned()).collect()
}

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
    let left = taps(&host, &opens, "leave");
    assert_eq!(left["rollouts"][0]["state"], "left");
    assert_eq!(
        shop.moves(),
        ["10.0 did", "100.0 did", "0.0 did", "10.0 did", "0.0 did"]
    );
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
