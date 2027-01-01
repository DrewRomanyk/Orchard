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
        match (previous.opening, self.opening) {
            (Some(old), Some(new)) => new > old,
            (None, None) => {
                matches!((previous.changed, self.changed), (Some(old), Some(new)) if new > old)
            }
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
                if ended {
                    if read["fields"]["reopens"] != 1 {
                        continue;
                    }
                    last = None;
                    ended = false;
                }
                if answer.get("gone").is_some() {
                    result.push('g');
                    continue;
                }
                if read.is_null() {
                    result.push('?');
                    pending = None;
                    continue;
                }
                let now = Evidence {
                    state: read["fields"]["state"].as_str().unwrap().into(),
                    version: read["version"].as_str().unwrap().into(),
                    opening: read["fields"]["reopens"].as_i64(),
                    changed: read["changedAt"]
                        .as_str()
                        .map(|v| v[11..16].replace(':', "").parse().unwrap()),
                };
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
