//! Return to a design after leaving its first, finished change out for one approval.
use crate::program::*;
use serde_json::{Value, json};
use std::{
    thread::sleep,
    time::{Duration, Instant},
};

pub fn yes(page: &Value) -> Value {
    let mut body = approval(page);
    body["changes"] = read_changes(page);
    if let Some(shown) = page["behind"].get("shown") {
        body["behind"] = shown.clone();
    }
    body
}

pub fn leave_data_out(host: &Orchard, task: &str, before_last: impl Fn()) {
    let path = format!("/api/tasks/{task}/approve");
    host.tap(&path, &yes(&host.task(task)));
    let data = || of(&host.task(task), 0);
    for name in ["Implement", "Verify", "Review"] {
        let (to, body) = start(&data(), name);
        host.tap(&to, &body);
        let began = Instant::now();
        loop {
            let page = data();
            let step = phase(&page, name);
            if step["status"] == "result"
                && step.get("handoffBlocked").is_none()
                && checks_ended(step)
            {
                break;
            }
            assert!(began.elapsed() < Duration::from_secs(30), "{step}");
            sleep(Duration::from_millis(50));
        }
        if name == "Review" {
            before_last();
        }
        let (to, mut body) = decide(&data(), name, "accept");
        body["despiteChecks"] = true.into();
        host.tap(&to, &body);
    }
    let page_only = TWO_CHANGES
        .replace(
            "```change\nname: data\ntitle: Quiet hours in the data\nstands on: nothing\n```\n\n",
            "",
        )
        .replace("stands on: data", "stands on: nothing");
    let page = host.tap(
        &format!("/api/tasks/{task}/design"),
        &json!({"after":1,"text":page_only}),
    );
    let out = host.tap(&path, &yes(&page));
    assert_eq!(out["changes"][1]["out"], true);
}

pub fn back(host: &Orchard, task: &str, design: &str) -> Value {
    let page = host.tap(
        &format!("/api/tasks/{task}/design"),
        &json!({"after":2,"text":design}),
    );
    let plan = host.get(&format!("/api/tasks/{task}/approval-plan"));
    assert_eq!(
        plan["returning"],
        json!([page["changes"][1]["id"]]),
        "{plan}"
    );
    page
}
