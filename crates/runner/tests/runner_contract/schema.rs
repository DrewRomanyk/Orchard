// Guards room: the contract that is written down and the one that Orchard reads are the same
//! The schemas say which keys may be missing or `null`. What Orchard reads has to agree.

use serde_json::{Map, Value};

use super::{examples, load, read_answer, read_request};

type Schema = Map<String, Value>;

/// Whether the schema takes the form of this value: its kinds, its keys and its fixed words. Limits
/// and patterns are left out, because nothing here changes them.
fn fits(all: &Value, schema: &Value, value: &Value) -> bool {
    let schema = schema.as_object().unwrap();
    schema.iter().all(|(word, says)| match &**word {
        "$ref" => {
            let place = says.as_str().unwrap().strip_prefix('#').unwrap();
            fits(all, all.pointer(place).unwrap(), value)
        }
        "oneOf" => says
            .as_array()
            .unwrap()
            .iter()
            .any(|one| fits(all, one, value)),
        "const" => says == value,
        "enum" => says.as_array().unwrap().contains(value),
        "type" => match says.as_str().unwrap() {
            "object" => value.is_object(),
            "array" => value.is_array(),
            "string" => value.is_string(),
            "integer" => value.is_u64(),
            "boolean" => value.is_boolean(),
            "null" => value.is_null(),
            other => panic!("the schema has a new type: {other}"),
        },
        "properties" => keys_fit(all, schema, value),
        "items" => {
            let items = value.as_array().into_iter().flatten();
            items.into_iter().all(|item| fits(all, says, item))
        }
        // `keys_fit` looks at these two.
        "required" | "additionalProperties" => schema.contains_key("properties"),
        // Which of its two halves a question has is a matter of content, see `refused.json`.
        "anyOf" => true,
        "$schema" | "$defs" | "title" | "description" | "pattern" | "maxLength" | "maxItems"
        | "minItems" | "uniqueItems" | "minimum" | "maximum" => true,
        other => panic!("the schema has a new word: {other}"),
    })
}

fn keys_fit(all: &Value, schema: &Schema, value: &Value) -> bool {
    let Some(object) = value.as_object() else {
        return true;
    };
    let keys = schema["properties"].as_object().unwrap();
    let required = schema["required"].as_array().unwrap();
    assert_eq!(schema["additionalProperties"], false);
    (required.iter()).all(|key| object.contains_key(key.as_str().unwrap()))
        && object
            .iter()
            .all(|(key, value)| keys.get(key).is_some_and(|key| fits(all, key, value)))
}

/// Every key that some object of the schema knows.
fn known(schema: &Value, keys: &mut Vec<String>) {
    match schema {
        Value::Object(all) => {
            let own = all.get("properties").and_then(Value::as_object);
            keys.extend(own.into_iter().flat_map(Map::keys).cloned());
            all.values().for_each(|one| known(one, keys));
        }
        Value::Array(all) => all.iter().for_each(|one| known(one, keys)),
        _ => {}
    }
}

/// Where the objects in this value are.
fn objects(value: &Value, at: &str, places: &mut Vec<String>) {
    match value {
        Value::Object(all) => {
            places.push(at.into());
            for (key, one) in all {
                objects(one, &format!("{at}/{key}"), places);
            }
        }
        Value::Array(all) => {
            for (number, one) in all.iter().enumerate() {
                objects(one, &format!("{at}/{number}"), places);
            }
        }
        _ => {}
    }
}

/// Leaves out each key of each example, and sets each key that the schema knows anywhere to `null`,
/// also where it is not there.
#[test]
fn what_may_be_missing_or_null_is_the_same_in_the_schema_and_for_orchard() {
    for (side, file) in [
        ("orchard", "request.schema.json"),
        ("runner", "answer.schema.json"),
    ] {
        let schema = load(file);
        let mut keys = vec![];
        known(&schema, &mut keys);
        keys.sort();
        keys.dedup();
        let is_read = |line: &Value| match side {
            "orchard" => read_request(line).is_ok(),
            _ => read_answer(line).is_ok(),
        };
        let mut seen = vec![];
        for example in examples() {
            let story = load(&example);
            let steps = story["steps"].as_array().unwrap().iter();
            for line in steps.filter_map(|step| step.get(side)) {
                assert!(fits(&schema, &schema, line) && is_read(line), "{line}");
                let mut places = vec![];
                objects(line, "", &mut places);
                for (place, key) in places
                    .iter()
                    .flat_map(|place| keys.iter().map(move |key| (place, key)))
                {
                    let changed = |change: &dyn Fn(&mut Schema)| {
                        let mut line = line.clone();
                        change(line.pointer_mut(place).unwrap().as_object_mut().unwrap());
                        let (allowed, read) = (fits(&schema, &schema, &line), is_read(&line));
                        assert_eq!(read, allowed, "{side} {place}/{key}: {line}");
                        allowed
                    };
                    let left_out = changed(&|object| drop(object.remove(key)));
                    let is_null = changed(&|object| drop(object.insert(key.clone(), Value::Null)));
                    if is_null || left_out {
                        seen.push(key.clone());
                    }
                }
            }
        }
        // Otherwise the examples have none of these any more, and nothing was compared.
        for key in nullable(&schema) {
            assert!(
                seen.contains(&key),
                "{side}: no example has a place for {key}"
            );
        }
    }
}

/// The keys that may be `null` or missing.
fn nullable(schema: &Value) -> Vec<String> {
    let mut found = vec![];
    match schema {
        Value::Object(all) => {
            if let (Some(keys), Some(required)) = (all.get("properties"), all.get("required"))
                && all.contains_key("additionalProperties")
            {
                let free = keys.as_object().unwrap().iter().filter(|(key, one)| {
                    let kinds = one.get("oneOf").and_then(Value::as_array);
                    let mut kinds = kinds.into_iter().flatten();
                    let is_needed = required
                        .as_array()
                        .unwrap()
                        .contains(&(**key).as_str().into());
                    !is_needed || kinds.any(|kind| kind["type"] == "null")
                });
                found.extend(free.map(|(key, _)| key.clone()));
            }
            found.extend(all.values().flat_map(nullable));
        }
        Value::Array(all) => found.extend(all.iter().flat_map(nullable)),
        _ => {}
    }
    found
}
