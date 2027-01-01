use std::time::Duration;

use serde_json::{Map, Value};

use super::at;
use crate::text::one_line;

/// True for the moment it was asked. Whoever asks notes the time, and drops a limit that started
/// again since then.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WhatIsLeft {
    /// Display only. In the source's order, including readings that cannot decide a start.
    pub rows: Vec<LimitReading>,
    /// Only windows understood by the reserve and reset rules.
    pub limits: Vec<LeftOf>,
    /// It said something else that can matter, and Orchard does not know what that means.
    pub more: bool,
    /// The same, but only what could be yet another limit. That one was reached is none.
    pub unsure: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LeftOf {
    /// The models that share this limit, in the tool's words. `None` if the tool makes no groups.
    pub of: Option<String>,
    /// Its place among the groups. Two of them can have the same words.
    pub group: usize,
    /// Such as "Weekly".
    pub name: String,
    /// In whole percent, rounded down.
    pub left: u8,
    /// Nothing at all is left, while `left` is also 0 for a last half percent.
    pub used_up: bool,
    /// In minutes from one start to the next. `None` if the tool does not say.
    pub lasts: Option<u32>,
    /// Seconds since 1970, UTC. `None` if the tool does not say.
    pub resets: Option<i64>,
}

/// For how long a tool may take. It has one more second to end, so nobody waits longer than 20 for the answer.
pub const LIMIT: Duration = Duration::from_secs(19);

/// Only this many windows can inform a start. An overflow makes the answer uncertain.
const MOST: usize = 30;

/// A source's key lasts across resets and reordering. All the measurements are optional.
/// Amounts are JSON numbers so that whole counts survive a trip through the Host.
#[derive(Clone, Debug, PartialEq, Eq, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct LimitReading {
    pub key: String,
    pub name: Option<String>,
    pub of: Option<String>,
    pub used: Option<serde_json::Number>,
    pub total: Option<serde_json::Number>,
    pub unit: Option<String>,
    /// Unix seconds.
    pub resets: Option<i64>,
}

impl WhatIsLeft {
    /// A source that reports amounts supplies no evidence for automatic starts or resets.
    pub fn reported(mut rows: Vec<LimitReading>) -> Option<Self> {
        let mut keys = std::collections::BTreeSet::new();
        for row in &mut rows {
            if row.key.trim().is_empty()
                || !keys.insert(&row.key)
                || one_line(&row.key, 160) != row.key
            {
                return None;
            }
            for field in [&mut row.name, &mut row.of, &mut row.unit] {
                *field = field
                    .take()
                    .map(|s| one_line(&s, 80))
                    .filter(|s| !s.is_empty());
            }
            row.resets = row.resets.and_then(moment);
        }
        Some(Self {
            rows,
            limits: vec![],
            more: false,
            unsure: true,
        })
    }

    pub fn percentages(windows: Vec<LeftOf>) -> Self {
        let all = windows
            .into_iter()
            .map(|one| {
                let key = format!("{:?}/{}", one.of, one.name);
                (key, 100.0 - f64::from(one.left), one)
            })
            .collect();
        Self::windows(all, false, false)
    }

    fn windows(all: Vec<(String, f64, LeftOf)>, unsure: bool, reached: bool) -> Self {
        let unsure = unsure || all.len() > MOST;
        let mut limits = Vec::new();
        let mut rows = Vec::new();
        let mut counts = std::collections::BTreeMap::new();
        for (key, used, one) in all {
            let count = counts.entry(key.clone()).or_insert(0);
            *count += 1;
            rows.push(LimitReading {
                key: format!("{key}/{count}"),
                name: (one.name != "Limit").then(|| one.name.clone()),
                of: one.of.clone(),
                used: serde_json::Number::from_f64(used),
                total: Some(100.into()),
                unit: Some("%".into()),
                resets: one.resets,
            });
            if limits.len() < MOST {
                limits.push(one);
            }
        }
        Self {
            rows,
            limits,
            more: unsure || reached,
            unsure,
        }
    }

    /// When work can go on after a run hit a limit a moment before this was read. `None` if nothing here
    /// is used up, if one that is does not say when it resets, and if they are for different models or
    /// there can be another limit, because then nobody knows which of them it was.
    pub fn resets_after(&self, now: i64) -> Option<i64> {
        if self.unsure {
            return None;
        }
        let used_up: Vec<_> = self.limits.iter().filter(|one| one.used_up).collect();
        let first = used_up.first()?;
        if used_up.iter().any(|one| one.group != first.group) {
            return None;
        }
        let resets = used_up.iter().map(|one| one.resets.filter(|at| *at > now));
        resets.collect::<Option<Vec<_>>>()?.into_iter().max()
    }
}

/// From `agy usage --json`. `None` if any of it is not what Orchard knows, because then the rest is
/// no better.
pub fn of_antigravity(out: &str) -> Option<WhatIsLeft> {
    let said: Value = serde_json::from_str(out).ok()?;
    if at(&said, "/status") != "SUCCESS" || at(&said, "/command/name") != "usage" {
        return None;
    }
    let data = said.pointer("/command/data")?.as_object()?;
    let mut more = has_others(data, &["description", "groups"]);
    let mut limits = Vec::new();
    for (place, group) in data.get("groups")?.as_array()?.iter().enumerate() {
        let group = group.as_object()?;
        more |= has_others(group, &["name", "description", "buckets"]);
        let of = Some(words(group.get("name"))?);
        let buckets = group.get("buckets")?.as_array()?;
        more |= buckets.is_empty();
        for limit in buckets {
            let limit = limit.as_object()?;
            let known = ["id", "name", "window", "remaining_fraction", "reset_time"];
            more |= has_others(limit, &known);
            let share = limit.get("remaining_fraction");
            let known = match limit.get("window").and_then(Value::as_str) {
                Some("weekly") => Some(10_080),
                Some("5h") => Some(300),
                _ => None,
            };
            let (name, share) = match (known, words(limit.get("name")), share) {
                // Without its share it could be used up, and the others would look like all.
                (Some(_), _, share) => (lasting(known), share?),
                (None, Some(name), Some(share)) => (name, share),
                // One that counts in another way.
                _ => {
                    more = true;
                    continue;
                }
            };
            let share = share.as_f64()? * 100.0;
            let bucket = words(limit.get("id")).unwrap_or_else(|| name.clone());
            let key = format!("{of:?}/{bucket}");
            // Subtracting a fraction in binary can turn 45% into 44.99999999999999%.
            let used = 100.0 - share;
            let rounded = (used * 1e9).round() / 1e9;
            let used = if rounded > 0.0 && rounded < 100.0 {
                rounded
            } else {
                used
            };
            limits.push((
                key,
                used,
                LeftOf {
                    of: of.clone(),
                    group: place,
                    name,
                    left: percent(share)?,
                    used_up: share <= 0.0,
                    lasts: known,
                    resets: limit
                        .get("reset_time")
                        .and_then(Value::as_str)
                        .and_then(seconds),
                },
            ));
        }
    }
    (!limits.is_empty()).then(|| WhatIsLeft::windows(limits, more, false))
}

/// From the answer of its app server to `account/rateLimits/read`. `None` as above.
pub fn of_codex(answer: &Value) -> Option<WhatIsLeft> {
    let answer = answer.as_object()?;
    let known = [
        "ordinaryUsageAllowed",
        "rateLimits",
        "rateLimitsByLimitId",
        "rateLimitResetCredits",
        "accountId",
        "rateLimitUpsell",
    ];
    // It can forbid the use for reasons that no share shows.
    let forbidden = answer.get("ordinaryUsageAllowed") == Some(&Value::Bool(false));
    let mut more = has_others(answer, &known);
    let mut reached = forbidden;
    let groups: Vec<_> = match answer.get("rateLimitsByLimitId") {
        Some(Value::Object(groups)) if !groups.is_empty() => {
            groups.iter().map(|(id, group)| (&**id, group)).collect()
        }
        None | Some(Value::Null | Value::Object(_)) => vec![("", answer.get("rateLimits")?)],
        // The other field may leave out a group that is used up.
        Some(_) => return None,
    };
    let is_alone = groups.len() == 1;
    let mut limits = Vec::new();
    for (place, (id, group)) in groups.into_iter().enumerate() {
        let group = group.as_object()?;
        let known = [
            "limitId",
            "limitName",
            "normalModelSlug",
            "primary",
            "secondary",
            "credits",
            "individualLimit",
            "spendControlReached",
            "planType",
            "rateLimitReachedType",
        ];
        let is_there = |field: &str| group.get(field).is_some_and(|value| !value.is_null());
        more |= has_others(group, &known)
            || is_there("individualLimit")
            || !(is_there("primary") || is_there("secondary"))
            || group.get("spendControlReached") == Some(&Value::Bool(true));
        if is_there("rateLimitReachedType") {
            reached = true;
            // Every other value is about credits or about the limit of a whole company.
            let which = group.get("rateLimitReachedType").and_then(Value::as_str);
            more |= which != Some("rate_limit_reached");
        }
        let source = words(group.get("limitId")).unwrap_or_else(|| one_line(id, 80));
        let id = Some(one_line(id, 80)).filter(|id| !is_alone && !id.is_empty());
        let of = words(group.get("limitName")).or(id);
        for window in ["primary", "secondary"] {
            if !is_there(window) {
                continue;
            }
            let key = format!("{source}/{window}");
            let window = group.get(window)?.as_object()?;
            let known = ["usedPercent", "windowDurationMins", "resetsAt"];
            more |= has_others(window, &known);
            let lasts = window.get("windowDurationMins").and_then(Value::as_i64);
            let lasts = lasts.and_then(|minutes| u32::try_from(minutes).ok());
            let lasts = lasts.filter(|minutes| *minutes > 0);
            let used = window.get("usedPercent")?.as_f64()?;
            let share = 100.0 - used;
            limits.push((
                key,
                used,
                LeftOf {
                    of: of.clone(),
                    group: place,
                    name: lasting(lasts),
                    left: percent(share)?,
                    used_up: share <= 0.0,
                    lasts,
                    resets: window
                        .get("resetsAt")
                        .and_then(Value::as_i64)
                        .and_then(moment),
                },
            ));
        }
    }
    (!limits.is_empty()).then(|| WhatIsLeft::windows(limits, more, reached))
}

/// The end of the year 9999.
const LAST: i64 = 253_402_300_799;

fn moment(at: i64) -> Option<i64> {
    (1..=LAST).contains(&at).then_some(at)
}

fn lasting(minutes: Option<u32>) -> String {
    const HOUR: u32 = 60;
    const DAY: u32 = 24 * HOUR;
    match minutes {
        Some(300) => "Five hours".into(),
        Some(10_080) => "Weekly".into(),
        Some(DAY) => "Daily".into(),
        Some(minutes @ 1..) if minutes % DAY == 0 => format!("{} days", minutes / DAY),
        Some(minutes @ 1..) if minutes % HOUR == 0 => format!("{} hours", minutes / HOUR),
        Some(minutes @ 1..) => format!("{minutes} minutes"),
        _ => "Limit".into(),
    }
}

fn has_others(fields: &Map<String, Value>, known: &[&str]) -> bool {
    fields.keys().any(|field| !known.contains(&&**field))
}

fn words(value: Option<&Value>) -> Option<String> {
    let words = one_line(value?.as_str()?, 80);
    (!words.is_empty()).then_some(words)
}

/// Rounded down, but not because a computer writes 0.29 as a little less.
#[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
fn percent(share: f64) -> Option<u8> {
    (0.0..=100.0)
        .contains(&share)
        .then(|| (share + 1e-9).floor() as u8)
}

/// Such as "2026-12-29T01:42:22Z". `None` for any other form.
fn seconds(time: &str) -> Option<i64> {
    let (date, clock) = time.strip_suffix('Z')?.split_once('T')?;
    let clock = match clock.split_once('.') {
        Some((clock, part)) if part.bytes().all(|b| b.is_ascii_digit()) => clock,
        Some(_) => return None,
        None => clock,
    };
    let numbers = |text: &str, mark: char, long: [usize; 3]| {
        let mut parts = text.split(mark);
        let mut next = |long: usize| {
            let part = parts.next().filter(|part| part.len() == long)?;
            let is_number = part.bytes().all(|b| b.is_ascii_digit());
            part.parse::<i64>().ok().filter(|_| is_number)
        };
        let found = [next(long[0])?, next(long[1])?, next(long[2])?];
        parts.next().is_none().then_some(found)
    };
    let [year, month, day] = numbers(date, '-', [4, 2, 2])?;
    let [hour, minute, second] = numbers(clock, ':', [2, 2, 2])?;
    let is_leap = |year: i64| year % 4 == 0 && (year % 100 != 0 || year % 400 == 0);
    let long = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    let long = |month: i64| {
        let days = usize::try_from(month - 1).ok().and_then(|at| long.get(at));
        days.map(|days| days + i64::from(month == 2 && is_leap(year)))
    };
    if year < 1970 || !(1..=long(month)?).contains(&day) || hour > 23 || minute > 59 || second > 60
    {
        return None;
    }
    let years: i64 = (1970..year)
        .map(|year| 365 + i64::from(is_leap(year)))
        .sum();
    let months: i64 = (1..month).filter_map(long).sum();
    moment((((years + months + day - 1) * 24 + hour) * 60 + minute) * 60 + second)
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn agy(groups: &Value) -> Option<WhatIsLeft> {
        let data = json!({ "description": "About it", "groups": groups });
        let said = json!({
            "conversation_id": "made-up", "status": "SUCCESS", "num_turns": 0,
            "command": { "name": "usage", "data": data },
        });
        of_antigravity(&said.to_string())
    }

    fn weekly(share: &Value) -> Value {
        json!({
            "id": "made-up", "name": "Weekly Limit Remaining", "window": "weekly",
            "remaining_fraction": share, "reset_time": "2026-12-29T01:42:22Z",
        })
    }

    #[test]
    fn every_reading_shows_but_only_thirty_can_inform_a_start() {
        let buckets = vec![weekly(&json!(0.0)); MOST + 1];
        let many = agy(&json!([{ "name": "A", "buckets": buckets }])).unwrap();
        assert_eq!((many.rows.len(), many.limits.len()), (31, 30));
        assert!(many.more && many.unsure);
        assert_eq!(many.resets_after(100), None);
        let keys: std::collections::BTreeSet<_> = many.rows.iter().map(|row| &row.key).collect();
        assert_eq!(keys.len(), 31);
        let group = |name, share: f64| json!({ "name": name, "buckets": [weekly(&json!(share))] });
        let a = group("A", 0.005);
        let b = group("B", 0.11);
        let before = agy(&json!([a, b])).unwrap();
        let after = agy(&json!([b, a])).unwrap();
        assert_eq!(before.rows[0], after.rows[1]);
        assert_eq!(before.rows[0].used, serde_json::Number::from_f64(99.5));
        assert_eq!(before.limits[0].left, 0);
        assert!(!before.limits[0].used_up);
        assert_eq!(before.resets_after(100), None);
    }

    #[test]
    fn a_source_can_leave_any_measurement_unknown_without_promising_a_reset() {
        let read = |rows: Value| WhatIsLeft::reported(serde_json::from_value(rows).unwrap());
        let partial = json!({"key":"one", "used":0, "unit":"requests", "resets":-1});
        let empty = json!({"key":"two"});
        let full = json!({"key":"three","used":100,"total":100,"unit":"%", "resets":200});
        let answer = read(json!([partial, empty, full])).unwrap();
        assert_eq!(answer.rows[0].used, Some(0.into()));
        assert_eq!(answer.rows[0].total, None);
        assert_eq!(answer.rows[0].resets, None);
        assert_eq!(answer.rows[1].used, None);
        assert!(answer.limits.is_empty() && answer.unsure);
        assert_eq!(answer.resets_after(100), None);
        assert!(read(json!([partial, partial])).is_none());
        assert!(read(json!([{"key":""}])).is_none());
        assert!(read(json!([])).unwrap().rows.is_empty());
    }

    fn short(found: &WhatIsLeft) -> Vec<String> {
        let one = |one: &LeftOf| {
            let of = one.of.as_deref().unwrap_or("-");
            let or = |number: Option<i64>| number.map_or("-".into(), |it| it.to_string());
            let (lasts, resets) = (or(one.lasts.map(i64::from)), or(one.resets));
            format!("{of}: {} {} {lasts} {resets}", one.name, one.left)
        };
        found.limits.iter().map(one).collect()
    }

    #[test]
    fn antigravity_says_what_is_left_for_each_group() {
        let hours = json!({
            "id": "made-up", "name": "Five Hour Limit Remaining", "window": "5h",
            "remaining_fraction": 1,
        });
        let monthly = json!({ "name": "Monthly\u{1b}[2J", "window": "30d",
            "remaining_fraction": 0.5, "reset_time": "soon" });
        let found = agy(&json!([
            { "name": "Gemini Models", "description": "", "buckets": [weekly(&json!(0.29)), hours] },
            { "name": "Others", "description": "", "buckets": [weekly(&json!(0)), monthly] },
        ]))
        .unwrap();
        assert_eq!(
            short(&found),
            [
                "Gemini Models: Weekly 29 10080 1798508542",
                "Gemini Models: Five hours 100 300 -",
                "Others: Weekly 0 10080 1798508542",
                "Others: Monthly[2J 50 - -",
            ]
        );
        assert!(!found.more);
        for share in [0.1199, 0.119_999_999] {
            let rounded = agy(&json!([{ "name": "A", "buckets": [weekly(&json!(share))] }]));
            assert_eq!(rounded.unwrap().limits[0].left, 11);
        }
    }

    #[test]
    fn what_orchard_does_not_know_yet_is_more_and_no_error() {
        let group = |field: &str, limits: &[Value]| {
            let mut group = json!({ "name": "A", "buckets": limits });
            group[field] = json!("made-up");
            agy(&json!([group]))
        };
        let good = weekly(&json!(0.5));
        let mut field = good.clone();
        field["credits"] = json!(3);
        let other = json!({ "name": "Requests", "remaining_count": 5 });
        for (field, limits) in [
            ("later", vec![good.clone()]),
            ("description", vec![field]),
            ("description", vec![good.clone(), other.clone()]),
        ] {
            let found = group(field, &limits).unwrap();
            assert!(found.more && found.limits.len() == 1, "{found:?}");
        }
        let many = group("description", &vec![good; MOST + 1]).unwrap();
        assert!(many.more && many.limits.len() == MOST);
        let groups = json!([{ "name": "A", "buckets": [weekly(&json!(1))] }, { "name": "B", "buckets": [] }]);
        assert!(agy(&groups).unwrap().more);
        // Nothing of it is understood, so it is no reading.
        assert_eq!(group("description", &[other]), None);
    }

    #[test]
    fn a_form_that_orchard_does_not_know_is_no_number() {
        for share in [json!(1.01), json!(-0.1), json!("0.5"), json!(null)] {
            let limits = [weekly(&json!(0.5)), weekly(&share)];
            let found = agy(&json!([{ "name": "A", "buckets": limits }]));
            assert_eq!(found, None, "{share}");
        }
        // A limit that is used up may have no share. The other one must not stand there alone.
        let mut used_up = weekly(&json!(0));
        used_up
            .as_object_mut()
            .unwrap()
            .remove("remaining_fraction");
        let limits = [used_up, weekly(&json!(0.81))];
        assert_eq!(agy(&json!([{ "name": "A", "buckets": limits }])), None);
        assert_eq!(agy(&json!([])), None);
        assert_eq!(agy(&json!({})), None);
        let other = json!({ "status": "ERROR", "command": { "name": "usage" } });
        for out in ["", "Signed out", "[]", &other.to_string()] {
            assert_eq!(of_antigravity(out), None, "{out}");
        }
    }

    fn codex_group(used: &Value) -> Value {
        json!({
            "limitId": "codex", "limitName": null, "normalModelSlug": null,
            "primary": { "usedPercent": used, "windowDurationMins": 300, "resetsAt": 1_800_000_000 },
            "secondary": { "usedPercent": 40, "windowDurationMins": 10080, "resetsAt": null },
            "credits": { "hasCredits": false, "unlimited": false, "balance": "0" },
            "individualLimit": null, "spendControlReached": false, "planType": "made-up",
            "rateLimitReachedType": null,
        })
    }

    fn codex_answer(groups: &Value) -> Value {
        json!({
            "ordinaryUsageAllowed": true, "rateLimits": codex_group(&json!(12)),
            "rateLimitsByLimitId": groups, "accountId": "made-up", "rateLimitUpsell": null,
            "rateLimitResetCredits": { "availableCount": 0, "credits": [] },
        })
    }

    #[test]
    fn codex_says_what_is_used() {
        let one = codex_answer(&json!({ "codex": codex_group(&json!(12)) }));
        for answer in [one.clone(), codex_answer(&json!(null))] {
            let found = of_codex(&answer).unwrap();
            let expected = ["-: Five hours 88 300 1800000000", "-: Weekly 60 10080 -"];
            assert_eq!(short(&found), expected);
            assert!(!found.more);
        }
        let mut other = codex_group(&json!(100));
        other["limitName"] = json!("Small ones");
        other["secondary"] = json!(null);
        let two = json!({ "codex": codex_group(&json!(12)), "other": other });
        assert_eq!(
            short(&of_codex(&codex_answer(&two)).unwrap()),
            [
                "codex: Five hours 88 300 1800000000",
                "codex: Weekly 60 10080 -",
                "Small ones: Five hours 0 300 1800000000"
            ]
        );
        for (field, value) in [
            ("ordinaryUsageAllowed", json!(false)),
            ("later", json!(null)),
        ] {
            let mut answer = one.clone();
            answer[field] = value;
            assert!(of_codex(&answer).unwrap().more, "{field}");
        }
        for (field, value) in [
            ("spendControlReached", json!(true)),
            ("individualLimit", json!({})),
            ("rateLimitReachedType", json!("made-up")),
            ("later", json!(null)),
        ] {
            let mut group = codex_group(&json!(12));
            group[field] = value;
            let answer = codex_answer(&json!({ "codex": group }));
            assert!(of_codex(&answer).unwrap().more, "{field}");
        }
        let mut group = codex_group(&json!(12));
        group["secondary"]["later"] = json!(1);
        assert!(
            of_codex(&codex_answer(&json!({ "codex": group })))
                .unwrap()
                .more
        );
        let mut silent = codex_group(&json!(12));
        silent["primary"] = json!(null);
        silent["secondary"] = json!(null);
        let groups = json!({ "": codex_group(&json!(12)), "silent": silent });
        let found = of_codex(&codex_answer(&groups)).unwrap();
        assert!(found.more && found.limits.iter().all(|one| one.of.is_none()));
        // Only if there is no list does the single one count.
        assert_eq!(
            of_codex(&codex_answer(&json!([codex_group(&json!(100))]))),
            None
        );
        for groups in [json!({}), json!(null)] {
            assert!(of_codex(&codex_answer(&groups)).is_some());
        }
        for used in [json!(101), json!(-1), json!("12"), json!(null)] {
            let answer = codex_answer(&json!({ "codex": codex_group(&used) }));
            assert_eq!(of_codex(&answer), None, "{used}");
        }
        assert_eq!(of_codex(&json!({ "rateLimits": {} })), None);
        assert_eq!(lasting(Some(43_200)), "30 days");
        assert_eq!(lasting(None), "Limit");
        for minutes in [
            json!(null),
            json!(0),
            json!(-300),
            json!("300"),
            json!(1_i64 << 40),
        ] {
            let mut group = codex_group(&json!(12));
            group["primary"]["windowDurationMins"] = minutes;
            let found = of_codex(&codex_answer(&json!({ "codex": group }))).unwrap();
            assert_eq!(short(&found)[0], "-: Limit 88 - 1800000000");
        }
    }

    #[test]
    fn a_limit_that_is_used_up_says_when_work_can_go_on() {
        let one = |of: &str, left, resets| LeftOf {
            of: (!of.is_empty()).then(|| of.into()),
            group: usize::from(of == "B"),
            name: "Weekly".into(),
            left,
            used_up: left == 0,
            lasts: None,
            resets,
        };
        let read = |limits: &[LeftOf], unsure| WhatIsLeft {
            rows: vec![],
            limits: limits.to_vec(),
            more: true,
            unsure,
        };
        let at = |limits: &[LeftOf]| read(limits, false).resets_after(100);
        assert_eq!(at(&[one("", 0, Some(101)), one("", 40, None)]), Some(101));
        // Both have to be over.
        assert_eq!(
            at(&[one("A", 0, Some(300)), one("A", 0, Some(200))]),
            Some(300)
        );
        assert_eq!(
            at(&[one("A", 0, Some(300)), one("B", 1, Some(400))]),
            Some(300)
        );
        for unknown in [
            vec![one("", 1, Some(200))],
            vec![one("", 0, None)],
            vec![one("", 0, Some(100))],
            vec![one("A", 0, Some(300)), one("A", 0, None)],
            vec![one("A", 0, Some(300)), one("A", 0, Some(99))],
            vec![one("A", 0, Some(300)), one("B", 0, Some(300))],
        ] {
            assert_eq!(at(&unknown), None, "{unknown:?}");
        }
        // It can be the limit that this one does not know.
        let known = one("", 0, Some(101));
        assert_eq!(read(&[known], true).resets_after(100), None);
    }

    /// The last half percent is no limit that a run reached, and what Orchard cannot read could be one.
    #[test]
    fn only_a_limit_that_is_read_whole_says_when() {
        let codex = |used: f64, field: &str, value: Value| {
            let mut group = codex_group(&json!(used));
            group[field] = value;
            let found = of_codex(&codex_answer(&json!({ "codex": group }))).unwrap();
            (found.limits[0].left, found.resets_after(100), found.more)
        };
        let resets = Some(1_800_000_000);
        let reached = "rateLimitReachedType";
        assert_eq!(codex(100.0, reached, json!(null)), (0, resets, false));
        let plain = json!("rate_limit_reached");
        assert_eq!(codex(100.0, reached, plain), (0, resets, true));
        assert_eq!(codex(99.6, reached, json!(null)), (0, None, false));
        for (field, value) in [
            (reached, json!("workspace_owner_credits_depleted")),
            ("individualLimit", json!({ "limit": "1" })),
            ("spendControlReached", json!(true)),
            ("later", json!(1)),
        ] {
            assert_eq!(codex(100.0, field, value), (0, None, true), "{field}");
        }
        let google = |share, name: &str| {
            let mut group = json!({ "name": "A", "buckets": [weekly(&json!(share))] });
            group[name] = json!("made-up");
            agy(&json!([group])).unwrap().resets_after(100)
        };
        assert_eq!(google(0.0, "description"), Some(1_798_508_542));
        assert_eq!(google(0.004, "description"), None);
        assert_eq!(google(0.0, "later"), None);
        // Two groups with the same words are still two.
        let twin = |resets: i64| {
            let mut group = codex_group(&json!(100.0));
            group["limitName"] = json!("Same");
            group["primary"]["resetsAt"] = json!(resets);
            group
        };
        let groups = json!({ "a": twin(1_800_000_000), "b": twin(1_800_009_000) });
        assert_eq!(
            of_codex(&codex_answer(&groups)).unwrap().resets_after(100),
            None
        );
        let bucket = weekly(&json!(0.0));
        let twins =
            json!([{ "name": "A", "buckets": [bucket] }, { "name": "A", "buckets": [bucket] }]);
        assert_eq!(agy(&twins).unwrap().resets_after(100), None);
    }

    #[test]
    fn a_time_is_read_or_left_out() {
        for (text, expected) in [
            ("1970-01-01T00:00:00Z", None),
            ("1970-01-01T00:00:01Z", Some(1)),
            ("2000-02-29T12:00:00Z", Some(951_825_600)),
            ("2027-01-15T08:00:00.123Z", Some(1_800_000_000)),
            ("9999-12-31T23:59:59Z", Some(LAST)),
            ("2027-02-29T00:00:00Z", None),
            ("2027-13-01T00:00:00Z", None),
            ("2027-00-01T00:00:00Z", None),
            ("2027-01-15T24:00:00Z", None),
            ("2027-01-15T08:00:00+01:00", None),
            ("2027-1-15T08:00:00Z", None),
            ("+027-01-15T08:00:00Z", None),
            ("2027-01-15", None),
            ("", None),
        ] {
            assert_eq!(seconds(text), expected, "{text}");
        }
    }
}
