use serde_json::Value;

use super::at;
use crate::text::one_line;

/// In the tool's own words.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Model {
    pub name: String,
    /// What people call it. Empty if the tool has no other word.
    pub title: String,
    /// The full name that a short one stands for at the moment.
    pub stands_for: Option<String>,
    /// From little to much. Empty if it takes none.
    pub efforts: Vec<String>,
    /// The one that it takes if nobody asks for one. At most one, and none if the tool does not say.
    pub is_default: bool,
}

/// As the tool named it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Answered {
    pub model: String,
    /// The tool asked for this one, and it is another.
    pub instead_of: Option<String>,
}

impl Answered {
    /// `None` if that is no name.
    pub(super) fn new(asked: &str, model: &str) -> Option<Self> {
        let is_other = is_a_model(asked) && !is_same(asked, model);
        is_a_model(model).then(|| Self {
            model: model.into(),
            instead_of: is_other.then(|| asked.into()),
        })
    }
}

/// A provider can add the date of a model to its name. Claude Code adds what else it asks of one,
/// as in `[1m]`.
fn is_same(asked: &str, model: &str) -> bool {
    let bare = |name: &str| name.split('[').next().unwrap_or_default().to_lowercase();
    let (asked, model) = (bare(asked), bare(model));
    let date = model.strip_prefix(&asked);
    date.is_some_and(|rest| match rest.strip_prefix('-') {
        Some(date) => date.len() == 8 && date.bytes().all(|b| b.is_ascii_digit()),
        None => rest.is_empty(),
    })
}

/// It becomes an argument of a program.
pub fn is_a_model(name: &str) -> bool {
    (1..=200).contains(&name.len())
        && name.bytes().all(|b| b.is_ascii_graphic())
        && !name.starts_with('-')
}

/// More than any tool offers. A page shows them all.
const MOST: usize = 100;

/// Leaves out what is no name, and what is there twice.
fn listed(found: impl Iterator<Item = Model>) -> Option<Vec<Model>> {
    let mut all: Vec<Model> = Vec::new();
    for mut model in found.filter(|model| is_a_model(&model.name)) {
        if all.len() == MOST {
            break;
        }
        model.title = one_line(&model.title, 80);
        model.stands_for = model.stands_for.filter(|name| is_a_model(name));
        model.efforts.retain(|effort| is_a_model(effort));
        if all.iter().all(|known| known.name != model.name) {
            all.push(model);
        }
    }
    (!all.is_empty()).then_some(all)
}

fn words<'a>(list: &'a Value, word: impl Fn(&'a Value) -> &'a Value) -> Vec<String> {
    let words = list.as_array().into_iter().flatten();
    let words = words.filter_map(|one| word(one).as_str());
    words.map(str::to_owned).collect()
}

/// From `codex debug models`. It hides some, such as one for its own reviews. It takes the first of
/// the others if nobody asks for one: its app server marks that one, checked with 0.179.0. Orchard
/// runs it without the owner's settings, so a model that stands there does not count.
pub fn of_codex(out: &str) -> Option<Vec<Model>> {
    let catalog: Value = serde_json::from_str(out).ok()?;
    let mut models: Vec<&Value> = catalog["models"].as_array()?.iter().collect();
    models.retain(|model| at(model, "/visibility") == "list");
    // The order in which it offers them itself.
    models.sort_by_key(|model| model["priority"].as_i64().unwrap_or(i64::MAX));
    let mut all = listed(models.into_iter().map(|model| Model {
        name: at(model, "/slug").into(),
        title: at(model, "/display_name").into(),
        stands_for: None,
        efforts: words(
            &model["supported_reasoning_levels"],
            |level| &level["effort"],
        ),
        is_default: false,
    }))?;
    all[0].is_default = true;
    Some(all)
}

/// From its answer to [`ASK_CLAUDE`], among other lines.
pub fn of_claude(out: &str) -> Option<Vec<Model>> {
    let answers = out
        .lines()
        .filter_map(|line| serde_json::from_str::<Value>(line).ok());
    let mut lists = answers
        .filter(|line| at(line, "/type") == "control_response")
        .filter_map(
            |mut line| match line.pointer_mut("/response/response/models")? {
                Value::Array(list) => Some(std::mem::take(list)),
                _ => None,
            },
        );
    let list = lists.next()?;
    // This one is what it takes if nobody asks for a model. The page has a choice of its own for that.
    let is_default = |model: &&Value| at(model, "/value") == "default";
    let default = list.iter().find(is_default);
    let default = default.and_then(|model| model["resolvedModel"].as_str());
    let list = list.iter().filter(|model| !is_default(model));
    let mut all = listed(list.map(|model| {
        Model {
            name: at(model, "/value").into(),
            title: at(model, "/displayName").into(),
            stands_for: model["resolvedModel"]
                .as_str()
                .filter(|full| *full != at(model, "/value"))
                .map(str::to_owned),
            efforts: words(&model["supportedEffortLevels"], |effort| effort),
            is_default: false,
        }
    }))?;
    let full = |model: &Model| model.stands_for.as_ref().unwrap_or(&model.name).clone();
    let default = all.iter_mut().find(|one| Some(&*full(one)) == default);
    if let Some(model) = default {
        model.is_default = true;
    }
    Some(all)
}

/// How a program that shows Claude Code begins with it. No task follows, so no model is asked.
pub const ASK_CLAUDE: &str = "{\"type\":\"control_request\",\"request_id\":\"orchard\",\
    \"request\":{\"subtype\":\"initialize\"}}\n";

#[cfg(test)]
mod tests {
    use super::*;

    fn names(models: &[Model]) -> Vec<&str> {
        models.iter().map(|model| &*model.name).collect()
    }

    #[test]
    fn codex_says_what_it_offers_in_its_own_order() {
        let level = |effort: &str| serde_json::json!({ "effort": effort, "description": "" });
        let model = |slug: &str, visibility: &str, priority: i64| {
            serde_json::json!({
                "slug": slug, "display_name": slug.to_uppercase(), "visibility": visibility,
                "priority": priority, "base_instructions": "long",
                "supported_reasoning_levels": [level("low"), level("ultra")],
            })
        };
        let models = [
            model("second", "list", 2),
            model("review", "hide", 0),
            model("first", "list", 1),
            model("first", "list", 3),
            model("--oss", "list", 4),
            model("two words", "list", 5),
        ];
        let found = of_codex(&serde_json::json!({ "models": models }).to_string()).unwrap();
        assert_eq!(names(&found), ["first", "second"]);
        assert_eq!([found[0].is_default, found[1].is_default], [true, false]);
        assert_eq!(
            (&*found[0].title, &*found[0].efforts),
            ("FIRST", &["low".into(), "ultra".into()][..])
        );
        for none in [
            "",
            "[]",
            "{\"models\":{}}",
            "{\"models\":[]}",
            "error: no such command",
        ] {
            assert_eq!(of_codex(none), None, "{none}");
        }
    }

    #[test]
    fn claude_says_what_a_short_name_stands_for() {
        let list = serde_json::json!([
            { "value": "default", "resolvedModel": "claude-big-1", "displayName": "Default" },
            { "value": "big", "resolvedModel": "claude-big-1", "displayName": "Big",
              "supportsEffort": true, "supportedEffortLevels": ["low", "max"] },
            { "value": "claude-old-1", "resolvedModel": "claude-old-1", "displayName": "Old" },
        ]);
        let answer = serde_json::json!({
            "type": "control_response",
            "response": { "subtype": "success", "request_id": "orchard",
                          "response": { "commands": [], "models": list } },
        });
        let out = format!("{{\"type\":\"system\"}}\nnot JSON\n{answer}\n");
        let found = of_claude(&out).unwrap();
        assert_eq!(names(&found), ["big", "claude-old-1"]);
        assert_eq!(found[0].stands_for.as_deref(), Some("claude-big-1"));
        assert_eq!(found[0].efforts, ["low", "max"]);
        assert_eq!((&found[1].stands_for, found[1].efforts.len()), (&None, 0));
        assert_eq!([found[0].is_default, found[1].is_default], [true, false]);
        let unknown = out.replacen("claude-big-1", "claude-new-1", 1);
        let found = of_claude(&unknown).unwrap();
        assert!(found.iter().all(|model| !model.is_default), "no guess");
        // A task could name models as well. Only the answer to the question counts.
        assert_eq!(of_claude(&list.to_string()), None);
        assert_eq!(of_claude("{\"type\":\"control_response\"}"), None);
    }
}
