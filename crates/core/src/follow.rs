//! A direct answer about one opening of one subject. Never use fields carried over
//! from an older reading, or the quiet baseline used to compare artifact events.
use crate::artifact::{Reading, Value};

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Evidence {
    pub state: String,
    pub version: String,
    pub opening: Option<i64>,
    pub changed: Option<i64>,
}

impl Evidence {
    /// A later paste cannot turn a delayed open answer into another opening.
    pub fn after_end(&self, previous: &Self) -> bool {
        if let Some(old) = previous.changed
            && self.changed.is_none_or(|new| new <= old)
        {
            return false;
        }
        match (previous.opening, self.opening) {
            (Some(old), Some(new)) => new > old,
            (None, None) => previous.changed.is_some(),
            _ => false,
        }
    }

    pub fn read(
        read: &Reading,
        field: &str,
        choices: &[String],
        again: Option<&str>,
    ) -> Option<Self> {
        let Value::Text(state) = read.fields.get(field)? else {
            return None;
        };
        if !choices.contains(state) || read.version.is_empty() {
            return None;
        }
        let opening = match again {
            None => None,
            Some(key) => {
                let Value::Number(n) = read.fields.get(key)? else {
                    return None;
                };
                if !(0.0..=9_007_199_254_740_991.0).contains(n) || n.fract() != 0.0 {
                    return None;
                }
                Some(*n as i64)
            }
        };
        Some(Self {
            state: state.clone(),
            version: read.version.clone(),
            opening,
            changed: read.source_at,
        })
    }
}

#[derive(Debug, Eq, PartialEq)]
pub enum Decision {
    Wait,
    Uncertain,
    Reopened,
    Confirm,
    End,
}

/// The caller binds a look to the subject and permission, consumes it once, and
/// supplies a pending answer only across uninterrupted, independent reads.
pub fn decide(
    last: &Evidence,
    pending: Option<&Evidence>,
    now: &Evidence,
    endings: &[String],
) -> Decision {
    use Decision::*;
    if let Some(old) = last.changed
        && now
            .changed
            .is_none_or(|new| new < old || new == old && last != now)
    {
        return Uncertain;
    }
    match (last.opening, now.opening) {
        (Some(old), Some(new)) if new > old => return Reopened,
        (old, new) if old != new => return Uncertain,
        _ => {}
    }
    if !endings.contains(&now.state) {
        Wait
    } else if now.changed.is_some() || pending == Some(now) {
        End
    } else {
        Confirm
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use Decision::*;
    use serde_json::Value as Json;

    #[test]
    fn all_openings_in_the_accepted_cases() {
        let examples: Json =
            serde_json::from_str(include_str!("../../../contracts/artifact/rounds.json")).unwrap();
        let expected = ["wwwe", "wew?", "wwwwwwce", "w?ce", "wg"];
        let cases = examples["cases"].as_array().unwrap();
        assert_eq!(cases.len(), expected.len());
        for (case, want) in cases.iter().zip(expected) {
            let mut result = String::new();
            let mut last = None;
            let mut pending = None;
            let ends: Vec<String> =
                serde_json::from_value(case["workflow"]["endOn"].clone()).unwrap();
            let mut ended = false;
            for step in case["steps"].as_array().unwrap() {
                let Some(answer) = step.get("answer") else {
                    continue;
                };
                let read = &answer["reading"];
                if answer.get("gone").is_some() {
                    result.push('g');
                    continue;
                }
                if read.is_null() {
                    result.push('?');
                    pending = None;
                    continue;
                }
                let field = case["state"]["field"].as_str().unwrap();
                let again = case["state"]["again"].as_str();
                let state = read["fields"][field].as_str().unwrap();
                let mut reading = Reading {
                    version: read["version"].as_str().unwrap().into(),
                    source_at: read["changedAt"]
                        .as_str()
                        .map(|v| v[11..16].replace(':', "").parse().unwrap()),
                    ..Reading::default()
                };
                reading
                    .fields
                    .insert(field.into(), Value::Text(state.into()));
                if let Some(key) = again {
                    reading.fields.insert(
                        key.into(),
                        Value::Number(read["fields"][key].as_f64().unwrap()),
                    );
                }
                let now = Evidence::read(&reading, field, &[state.into()], again).unwrap();
                if ended {
                    if !now.after_end(last.as_ref().unwrap()) {
                        assert_eq!(last.as_ref(), Some(&now));
                        continue;
                    }
                    last = None;
                    ended = false;
                }
                let decision = last
                    .as_ref()
                    .map_or(Wait, |old| decide(old, pending.as_ref(), &now, &ends));
                pending = None;
                result.push(match decision {
                    Wait => {
                        last = Some(now);
                        'w'
                    }
                    Confirm => {
                        pending = Some(now);
                        'c'
                    }
                    End => {
                        last = Some(now);
                        ended = true;
                        'e'
                    }
                    Uncertain => '?',
                    Reopened => panic!("another opening"),
                });
            }
            assert_eq!(result, want, "{}", case["example"]);
        }
    }

    #[test]
    fn only_a_complete_declared_choice_and_opening_can_be_evidence() {
        let mut reading = Reading {
            version: "version".into(),
            ..Reading::default()
        };
        let evidence = |r: &Reading| {
            Evidence::read(r, "state", &["open".into(), "closed".into()], Some("again"))
        };
        reading.fields.insert("again".into(), Value::Number(0.0));
        assert!(evidence(&reading).is_none());
        for invalid in [Value::Number(1.0), Value::Text("unknown".into())] {
            reading.fields.insert("state".into(), invalid);
            assert!(evidence(&reading).is_none());
        }
        reading
            .fields
            .insert("state".into(), Value::Text("open".into()));
        let first = evidence(&reading).unwrap();
        assert!(!first.after_end(&first));
        reading.fields.remove("again");
        assert!(evidence(&reading).is_none());
        for invalid in [-1.0, 1.5, 9_007_199_254_740_992.0] {
            reading
                .fields
                .insert("again".into(), Value::Number(invalid));
            assert!(evidence(&reading).is_none());
        }
        reading.fields.insert("again".into(), Value::Number(1.0));
        assert!(evidence(&reading).unwrap().after_end(&first));
        reading.version.clear();
        assert!(evidence(&reading).is_none());
    }

    #[test]
    fn a_new_opening_without_a_count_needs_an_unambiguous_order() {
        let old = Evidence {
            state: "closed".into(),
            version: "snapshot".into(),
            opening: None,
            changed: Some(10),
        };
        let mut open = Evidence {
            state: "open".into(),
            ..old.clone()
        };
        for time in [None, Some(9), Some(10), Some(11)] {
            open.changed = time;
            assert_eq!(open.after_end(&old), time == Some(11));
            let next = Evidence {
                opening: Some(1),
                ..open.clone()
            };
            let prior = Evidence {
                opening: Some(0),
                ..old.clone()
            };
            assert_eq!(next.after_end(&prior), time == Some(11));
        }
        assert!(!open.after_end(&Evidence {
            changed: None,
            ..old
        }));
    }

    #[test]
    fn only_fresh_state_of_the_same_opening_counts() {
        let open = Evidence {
            state: "open".into(),
            version: "a".into(),
            opening: Some(2),
            changed: Some(3),
        };
        let mut next = Evidence {
            state: "closed".into(),
            ..open.clone()
        };
        let ends = ["closed".into()];
        for time in [Some(2), Some(3), None] {
            next.changed = time;
            assert_eq!(decide(&open, None, &next, &ends), Uncertain);
        }
        next.changed = Some(4);
        for (opening, result) in [
            (None, Uncertain),
            (Some(1), Uncertain),
            (Some(3), Reopened),
            (Some(2), End),
        ] {
            next.opening = opening;
            assert_eq!(decide(&open, None, &next, &ends), result);
        }
        assert_eq!(decide(&open, None, &next, &["merged".into()]), Wait);
        let old = Evidence {
            changed: None,
            ..open
        };
        next.changed = None;
        assert_eq!(decide(&old, None, &next, &ends), Confirm);
        for other in [
            Evidence {
                version: "b".into(),
                ..next.clone()
            },
            old.clone(),
            Evidence {
                opening: Some(1),
                ..next.clone()
            },
        ] {
            assert_eq!(decide(&old, Some(&other), &next, &ends), Confirm);
        }
        assert_eq!(decide(&old, Some(&next), &next, &ends), End);
    }
}
