use serde_json::Value as Json;

use super::*;

const WHOLE: &str = "# Alarms\n\n```change\nname: in-the-data\ntitle: Keep the alarms in the data\n\
    stands on: nothing\n```\n\nThen:\n\n```change\nname: on-the-page\ntitle: Show them\n\
    stands on: in-the-data\n```\n";

#[test]
fn the_format_is_the_one_of_the_contract() {
    let cases = include_str!("../../../../contracts/change/cases.json");
    let cases: Json = serde_json::from_str(cases).unwrap();
    let text = |lines: &Json| {
        let lines = lines.as_array().unwrap().iter();
        let lines: Vec<_> = lines.map(|line| line.as_str().unwrap()).collect();
        lines.join("\n")
    };
    for one in cases["read"].as_array().unwrap() {
        let read: Vec<_> = named(&text(&one["design"]))
            .unwrap()
            .into_iter()
            .map(|one| serde_json::json!([one.name, one.title, one.stands_on]))
            .collect();
        assert_eq!(Json::from(read), one["changes"], "{}", one["why"]);
    }
    for one in cases["refused"].as_array().unwrap() {
        let said = named(&text(&one["design"])).unwrap_err();
        assert_eq!(said, one["says"].as_str().unwrap(), "{}", one["why"]);
    }
}

/// Whoever reads the design would believe that Orchard makes a change of it.
#[test]
fn nothing_that_looks_like_a_change_is_passed_over() {
    assert_eq!(named(WHOLE).map(|all| all.len()), Ok(2));
    for line in ["\r", "\r\n", "\u{2028}", "\u{2029}"] {
        assert_eq!(named(&WHOLE.replace('\n', line)), named(WHOLE), "{line:?}");
    }
    for begins in [
        "1. ```change",
        "> ```change",
        "```change:",
        "```changes",
        "```yaml change",
        "~~~~ Change",
        "```",
        "",
    ] {
        let design = WHOLE.replacen("```change", begins, 1);
        assert!(named(&design).is_err(), "{begins}");
    }
    // Also if no line in it could be one of a change.
    for begins in ["```changes", "```Change"] {
        let broken = format!("{begins}\nname: data\ntitle: Data\n```");
        assert!(named(&broken).is_err(), "{begins}");
    }
    for other in [
        "```js change.js\nconst change = 1;\n```",
        "```rust change the label\nlet change = 1;\n```",
        "```text a change\nThe button moved.\n```",
        "This stands on: the shoulders of others.",
        "Each change is a line.",
    ] {
        assert_eq!(named(other), Ok(vec![]), "{other}");
    }
}

#[test]
fn a_task_has_no_more_changes_than_somebody_reads() {
    let many = |count: usize| {
        let one = |at| format!("```change\nname: n{at}\ntitle: A\nstands on: nothing\n```\n");
        (0..count).map(one).collect::<String>()
    };
    assert_eq!(named(&many(MOST)).unwrap().len(), MOST);
    assert!(named(&many(MOST + 1)).is_err());
}

fn change(name: &str) -> Change {
    let (name, title) = (name.into(), "A".into());
    Change {
        name,
        title,
        stands_on: None,
    }
}
const fn had<'a>(id: &'a str, name: Option<&'a str>) -> Had<'a> {
    Had {
        id,
        name,
        is_merged: false,
        is_out: false,
    }
}
const fn merged<'a>(id: &'a str, name: Option<&'a str>) -> Had<'a> {
    Had {
        is_merged: true,
        ..had(id, name)
    }
}

#[test]
fn the_name_decides_which_change_stays_the_same() {
    let there = [
        had("t-1", Some("a")),
        merged("t-2", Some("b")),
        had("t-3", Some("c")),
    ];
    let found = becomes(&[change("c"), change("d")], &there).unwrap();
    assert_eq!(found.lines, [Some("t-3"), None]);
    // What is merged stays, also when the design does not name it any more.
    assert_eq!(found.out, ["t-1"]);
    // One that was taken out comes back with what was built for it, and is not taken out twice.
    let there = [
        Had {
            is_out: true,
            ..there[0]
        },
        there[2],
    ];
    assert_eq!(
        becomes(&[change("a")], &there).unwrap(),
        Becomes {
            lines: vec![Some("t-1")],
            out: vec!["t-3"],
            goes_on: None,
        }
    );
    assert_eq!(becomes(&[change("c")], &there).unwrap().out, [""; 0]);
}

#[test]
fn the_work_from_before_there_were_names_goes_on_as_the_first_change() {
    let both = [change("a"), change("b")];
    let found = becomes(&both, &[had("t-1", None)]).unwrap();
    assert_eq!(
        found,
        Becomes {
            lines: vec![Some("t-1"), None],
            out: vec![],
            goes_on: Some("t-1"),
        }
    );
    // What is merged is over, so all that the design names is new.
    let found = becomes(&both, &[merged("t-1", None)]).unwrap();
    assert_eq!(
        found,
        Becomes {
            lines: vec![None, None],
            ..Default::default()
        }
    );
}

#[test]
fn a_design_without_names_is_for_a_task_with_one_change() {
    for one in [had("t-1", None), had("t-1", Some("a")), merged("t-1", None)] {
        assert_eq!(becomes(&[], &[one]), Ok(Becomes::default()));
    }
    let two = [had("t-1", Some("a")), merged("t-2", Some("b"))];
    assert!(becomes(&[], &two).is_err());
    let one = [
        two[0],
        Had {
            is_out: true,
            ..had("t-2", Some("b"))
        },
    ];
    assert_eq!(becomes(&[], &one), Ok(Becomes::default()));
}
