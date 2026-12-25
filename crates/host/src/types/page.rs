//! Writes the contract as TypeScript. After a change of a type, write the page's copy again with
//! `ORCHARD_WRITE_TYPES=1 cargo test -p orchard-host --lib types`.

use std::{env, fs};

use ts_rs::{Config, TS};

use super::*;

const FILE: &str = concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../web/src/api/generated.ts"
);
const TOP: &str = "\
// Written from crates/host/src/types.rs. Do not edit it here. The top of crates/host/src/types/page.rs
// says how to write it again.
";

/// One type: its name, and how the file declares it.
pub(super) type Declared = (String, String);

pub(super) fn declared<T: TS>(cfg: &Config) -> Declared {
    let docs = T::docs().unwrap_or_default();
    (T::name(cfg), laid_out(&docs, &T::decl(cfg)))
}

/// Text in the page. What it may contain is checked when it arrives.
impl TS for RequestId {
    type WithoutGenerics = Self;
    type OptionInnerType = Self;

    fn name(cfg: &Config) -> String {
        String::name(cfg)
    }

    fn inline(cfg: &Config) -> String {
        String::inline(cfg)
    }
}

/// `ts-rs` puts all fields on one line. Here each one gets its own, so a change is easy to read.
fn laid_out(docs: &str, declaration: &str) -> String {
    let mut lines = comment(docs);
    let mut rest = format!("export {declaration}");
    while !rest.is_empty() {
        let after = rest.split_off(rest.find("/**").unwrap_or(rest.len()));
        for code in rest.split_inclusive(['{', ',']).map(str::trim) {
            match code {
                "" => {}
                _ if code.starts_with("export ") || code == "};" => lines.push(code.into()),
                field => lines.push(format!("  {field}")),
            }
        }
        let (docs, after) = after.split_once("*/").unwrap_or_default();
        lines.extend(comment(docs).iter().map(|line| format!("  {line}")));
        rest = after.into();
    }
    lines.join("\n") + "\n"
}

fn comment(docs: &str) -> Vec<String> {
    let text = docs.trim().trim_start_matches("/**");
    let text = text.trim_end_matches("*/");
    let lines = text.lines().map(|line| line.trim().trim_start_matches('*'));
    let lines: Vec<_> = lines.map(str::trim).filter(|l| !l.is_empty()).collect();
    match lines.as_slice() {
        [] => vec![],
        [line] => vec![format!("/** {line} */")],
        _ => format!("/**\n * {}\n */", lines.join("\n * "))
            .lines()
            .map(String::from)
            .collect(),
    }
}

/// A `0` or an empty value means no to whoever sets it, so the check must not write then.
fn may_write(asked: Option<&str>) -> bool {
    asked == Some("1")
}

#[test]
fn only_a_1_writes_the_types() {
    assert!(may_write(Some("1")));
    for asked in [None, Some(""), Some("0"), Some("true"), Some("11")] {
        assert!(!may_write(asked), "{asked:?}");
    }
}

#[test]
fn the_page_has_the_types_of_the_host() {
    // All numbers here are counts or milliseconds, so none loses digits in the page.
    let cfg = Config::new().with_large_int("number");
    let mut all = [words(&cfg), sent(&cfg), received(&cfg)].concat();
    all.push(declared::<CheckCommand>(&cfg));
    all.push(declared::<AcceptBy>(&cfg));
    all.push(declared::<Asks>(&cfg));
    all.push(declared::<HowToTry>(&cfg));
    all.push(declared::<StartsShown>(&cfg));
    all.push(declared::<PaidByUse>(&cfg));
    all.push(declared::<AwaitedFlag>(&cfg));
    all.push(declared::<VersionOf>(&cfg));
    all.push(declared::<Sends>(&cfg));
    all.push(declared::<NotPassed>(&cfg));
    all.push(declared::<SendingShown>(&cfg));
    all.sort();
    let all: Vec<_> = all.into_iter().map(|(_, text)| text).collect();
    let limits = [
        ("LONGEST_TITLE", LONGEST_TITLE),
        ("LONGEST_DESIGN", LONGEST_DESIGN),
        ("LONGEST_MESSAGE", LONGEST_MESSAGE),
    ];
    let limits = limits.map(|(name, most)| format!("export const {name} = {most};\n"));
    let note =
        "/** What the Host refuses is longer than this, by `length`. Say it before the tap. */";
    let for_lead = format!(
        "/** A Lead gets no more characters of all threads together. The oldest messages are missing then. */\n\
         export const LONGEST_FOR_LEAD = {};\n",
        orchard_store::LONGEST_FOR_LEAD
    );
    let limits = limits.concat();
    let text = format!("{TOP}\n{note}\n{limits}\n{for_lead}\n{}", all.join("\n"));
    if may_write(env::var("ORCHARD_WRITE_TYPES").ok().as_deref()) {
        fs::write(FILE, &text).unwrap();
    }
    assert!(
        fs::read_to_string(FILE).unwrap_or_default() == text,
        "web/src/api/generated.ts is not what the Host has now. The top of {} says how to write it.",
        file!()
    );
}
