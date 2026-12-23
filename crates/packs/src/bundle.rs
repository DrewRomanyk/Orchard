//! Reads a private folder that brings packs, extensions, kinds, connectors and runners. It fits as a whole
//! or not at all, because a workflow without its connector would look as if it worked.

use std::path::{Path, PathBuf};

use serde::{Deserialize, de::DeserializeOwned};
use serde_json::Value;

use crate::{
    Checked, Extension, FORMAT, Invalid, Loaded, Pack, RunnerPlugin, check_format, check_line,
    check_list, check_name, check_version, ensure,
    extension::{check_command, check_kind, command},
    files::{Folder, MISSING},
    not_null, object,
};

const MANIFEST: &str = "bundle.json";
const MOST_PARTS: usize = 32;

/// The skills of `packs/orchard`. A test compares them. An agent must not take a skill of a bundle
/// for one about Orchard.
const OWN_SKILLS: [&str; 3] = ["work-on-orchard", "extend-orchard", "project-lead"];

const TOKEN: &str = "token must hold commands under read and act, such as \
    [\"desk-login\", \"token\"], and never a token itself";

/// Kinds that Orchard describes itself, so that every flag system looks the same.
const OWN_KINDS: [&str; 3] = ["pull_request", "feature_flag", "metric"];

/// The names of `contracts/bundle/kind.schema.json`. A test compares them.
const ICONS: &str = "\
    tree wave bolt box star house leaf sun moon cloud drop flame mountain flower heart bell \
    book pencil chart line clock calendar camera music film globe pin compass boat rocket \
    car key lock shield flag tag cart coin gift cup wrench gear code terminal database \
    server chip phone screen mail chat person people eye puzzle game flask heartbeat";

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Bundle {
    /// The real path.
    pub folder: PathBuf,
    pub name: String,
    pub version: String,
    pub description: String,
    pub packs: Vec<Pack>,
    /// What fits and does nothing yet. Orchard runs no program of a bundle.
    pub later: Vec<Later>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Later {
    pub part: Part,
    pub name: String,
    pub description: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Part {
    Extension,
    Kind,
    Connector,
    Runner,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct BundleFile {
    format: u32,
    name: String,
    version: String,
    description: String,
    #[serde(default)]
    packs: Vec<String>,
    #[serde(default)]
    extensions: Vec<String>,
    #[serde(default)]
    kinds: Vec<String>,
    #[serde(default)]
    connectors: Vec<String>,
    #[serde(default)]
    runners: Vec<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct KindFile {
    format: u32,
    name: String,
    description: String,
    icon: String,
    #[serde(default, deserialize_with = "not_null")]
    stages: Option<Vec<String>>,
    fields: Vec<Field>,
    #[serde(default)]
    card: Vec<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Field {
    id: String,
    label: String,
    #[serde(rename = "type")]
    of: Type,
    #[serde(default, deserialize_with = "not_null")]
    unit: Option<String>,
    #[serde(default, deserialize_with = "not_null")]
    options: Option<Vec<String>>,
    #[serde(default, deserialize_with = "not_null")]
    columns: Option<Vec<Field>>,
}

#[derive(Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
enum Type {
    Text,
    Number,
    YesNo,
    Time,
    Choice,
    Link,
    Markdown,
    Table,
    Image,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ConnectorFile {
    format: u32,
    name: String,
    version: String,
    description: String,
    command: Vec<String>,
    reads: Vec<Reads>,
    acts: Vec<Act>,
    /// Read by `check_token`, because serde repeats what it did not expect.
    #[serde(default, deserialize_with = "not_null")]
    token: Option<Value>,
    time_limit_seconds: u64,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Reads {
    kind: String,
    links: Vec<String>,
}

/// Everything a connector may ever change outside. Never add a decision of the owner here.
#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
enum Act {
    SetExposure,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Token {
    #[serde(default, deserialize_with = "not_null")]
    read: Option<Vec<String>>,
    #[serde(default, deserialize_with = "not_null")]
    act: Option<Vec<String>>,
}

/// `taken` are the packs that are there already. They keep their names, and so does the first of
/// two bundles.
pub fn load_bundles(folders: &[PathBuf], taken: &[Pack]) -> Loaded<Bundle> {
    let (mut ready, mut refused) = (Vec::<Bundle>::new(), Vec::new());
    for folder in folders {
        let found = load_bundle(folder).and_then(|new| {
            let refuse = |why| Err(invalid(&new.folder, why));
            if ready.iter().any(|old| old.name == new.name) {
                return refuse(format!(
                    "Another bundle is already called '{}'. Attach only one of them.",
                    new.name
                ));
            }
            let is_taken = |pack: &&Pack| {
                let bundled = ready.iter().flat_map(|old| &old.packs);
                (taken.iter().chain(bundled)).any(|old| old.name == pack.name)
            };
            if let Some(pack) = new.packs.iter().find(is_taken) {
                return refuse(format!(
                    "Another pack is already called '{}'. Rename one, or leave the other one out.",
                    pack.name
                ));
            }
            Ok(new)
        });
        match found {
            Ok(new) => ready.push(new),
            Err(why) => refused.push(why),
        }
    }
    Loaded { ready, refused }
}

/// Refused with one sentence, which names the file inside the bundle.
pub fn load_bundle(folder: &Path) -> Result<Bundle, Invalid> {
    let opened = Folder::open(folder).map_err(|error| {
        let why = match &*error.why {
            MISSING => "There is no such folder.".into(),
            why => format!("The folder cannot be opened: {why}."),
        };
        invalid(folder, why)
    })?;
    read_bundle(&opened).map_err(|why| invalid(opened.path(), why))
}

fn invalid(path: &Path, why: String) -> Invalid {
    Invalid::new(path, &why)
}

fn read_bundle(folder: &Folder) -> Result<Bundle, String> {
    if folder
        .text(MANIFEST)
        .is_err_and(|error| error.why == MISSING)
    {
        return Err(format!(
            "{MANIFEST} is missing. Give the folder that holds it."
        ));
    }
    let file: BundleFile = manifest(folder, MANIFEST, check_bundle)?;
    let packs = file.packs.iter().map(|name| read_pack(folder, &file, name));
    let packs = packs.collect::<Result<Vec<_>, _>>()?;
    let mut later = Vec::new();
    for name in &file.extensions {
        let at = format!("extensions/{name}");
        let path = format!("{at}/extension.json");
        look_at_format(folder, &path)?;
        let extension = folder.inside(&at).and_then(Extension::read);
        let extension = extension.map_err(|error| sentence(folder, &error))?;
        same_as_folder(&path, &extension.name, name)?;
        later.push(Later {
            part: Part::Extension,
            name: extension.name,
            description: extension.description,
        });
    }
    for name in &file.kinds {
        let path = format!("kinds/{name}.json");
        let kind: KindFile = manifest(folder, &path, check_described)?;
        let known = |id: &&String| !kind.fields.iter().any(|field| field.id == **id);
        if let Some(missing) = kind.card.iter().find(known) {
            return Err(format!(
                "{path} puts '{missing}' on the card, which is not one of its fields."
            ));
        }
        later.push(Later {
            part: Part::Kind,
            name: format!("{}/{name}", file.name),
            description: kind.description,
        });
    }
    let mut claimed = Vec::new();
    for name in &file.connectors {
        later.push(read_connector(folder, &file, name, &mut claimed)?);
    }
    for name in &file.runners {
        let at = format!("runners/{name}");
        let path = format!("{at}/runner.json");
        look_at_format(folder, &path)?;
        let runner = folder.inside(&at).and_then(RunnerPlugin::read);
        let runner = runner.map_err(|error| sentence(folder, &error))?;
        same_as_folder(&path, &runner.name, name)?;
        later.push(Later {
            part: Part::Runner,
            name: runner.name,
            description: runner.description,
        });
    }
    Ok(Bundle {
        folder: folder.path().into(),
        name: file.name,
        version: file.version,
        description: file.description,
        packs,
        later,
    })
}

fn read_pack(folder: &Folder, bundle: &BundleFile, name: &str) -> Result<Pack, String> {
    let at = format!("packs/{name}");
    let path = format!("{at}/pack.json");
    look_at_format(folder, &path)?;
    let pack = folder.inside(&at).and_then(|inside| Pack::read(&inside));
    let pack = pack.map_err(|error| sentence(folder, &error))?;
    same_as_folder(&path, &pack.name, name)?;
    let mut skills = pack.skills.iter().map(|skill| &*skill.name);
    if let Some(taken) = skills.find(|skill| OWN_SKILLS.contains(skill)) {
        return Err(format!(
            "{path} has the skill '{taken}', which is one of Orchard's own. Give it another name."
        ));
    }
    let own = &bundle.name;
    let rest = name.strip_prefix(own.as_str());
    ensure(
        rest.is_some_and(|rest| rest.is_empty() || rest.starts_with('-')),
        || format!("{path} must be named '{own}' or start with '{own}-'."),
    )?;
    Ok(pack)
}

fn read_connector(
    folder: &Folder,
    bundle: &BundleFile,
    name: &str,
    claimed: &mut Vec<String>,
) -> Result<Later, String> {
    let at = format!("connectors/{name}");
    let path = format!("{at}/connector.json");
    let file: ConnectorFile = manifest(folder, &path, check_connector)?;
    same_as_folder(&path, &file.name, name)?;
    for reads in file.reads {
        if let Some((_, kind)) = reads.kind.split_once('/') {
            let own = reads.kind == format!("{}/{kind}", bundle.name);
            ensure(
                own && bundle.kinds.iter().any(|listed| listed == kind),
                || {
                    let kind = &reads.kind;
                    format!("{path} reads '{kind}', which this bundle does not list.")
                },
            )?;
        }
        for link in reads.links {
            // Otherwise two connectors, or two kinds, could answer for one link.
            if let Some(old) = claimed.iter().find(|old| overlap(old, &link)) {
                return Err(format!("{path} reads {link}, which overlaps with {old}."));
            }
            claimed.push(link);
        }
    }
    let inside = folder.inside(&at);
    let found = inside.and_then(|inside| command(&inside, &file.command));
    found.map_err(|error| sentence(folder, &error))?;
    Ok(Later {
        part: Part::Connector,
        name: file.name,
        description: file.description,
    })
}

/// The format comes first. Otherwise a newer file would be called broken instead of newer.
fn look_at_format(folder: &Folder, path: &str) -> Checked {
    let text = folder.text(path).map_err(|error| match &*error.why {
        // A folder above it may be what is missing, but this is the file to add.
        MISSING => format!("{path} is missing."),
        _ => sentence(folder, &error),
    })?;
    let found: Value = object(&text).map_err(|why| unfit(path, &why))?;
    let format = found["format"].as_u64().unwrap_or(0);
    ensure(format <= u64::from(FORMAT), || {
        format!(
            "{path} has format {format}, and this Orchard reads format {FORMAT}. Update Orchard, \
             or go back to an older version of the bundle."
        )
    })
}

fn manifest<T: DeserializeOwned>(
    folder: &Folder,
    path: &str,
    check: impl Fn(&T) -> Checked,
) -> Result<T, String> {
    look_at_format(folder, path)?;
    let text = folder
        .text(path)
        .map_err(|error| sentence(folder, &error))?;
    let read = object(&text).and_then(|file| check(&file).map(|()| file));
    read.map_err(|why| unfit(path, &why))
}

fn sentence(folder: &Folder, error: &Invalid) -> String {
    let path = error.path.strip_prefix(folder.path());
    let path = path.unwrap_or(&error.path).display().to_string();
    match &*error.why {
        MISSING => format!("{path} is missing."),
        why => unfit(&path, why),
    }
}

/// An unknown field is the one mistake that may be no mistake.
fn unfit(path: &str, why: &str) -> String {
    let field = why.strip_prefix("unknown field `");
    match field.and_then(|rest| rest.split_once('`')) {
        Some((field, _)) => format!(
            "{path} has the field '{field}', which this Orchard does not know. It is a mistake, \
             or the bundle needs a newer Orchard."
        ),
        None => format!("{path} does not fit: {}.", why.trim_end_matches('.')),
    }
}

fn same_as_folder(path: &str, name: &str, folder: &str) -> Checked {
    ensure(name == folder, || {
        format!("{path} is named '{name}' in a folder named '{folder}'.")
    })
}

fn check_bundle(file: &BundleFile) -> Checked {
    check_format(file.format)?;
    check_name("name", &file.name)?;
    let mut words = file.name.split('-');
    let whole = file.name.len() <= 40 && words.all(|word| !word.is_empty());
    ensure(whole && file.name.contains('-'), || {
        let name = &file.name;
        format!("name '{name}' needs two words, such as example-tools, and at most 40 characters")
    })?;
    check_version(&file.version)?;
    check_line("description", &file.description, 1024)?;
    for (field, names) in [
        ("packs", &file.packs),
        ("extensions", &file.extensions),
        ("kinds", &file.kinds),
        ("connectors", &file.connectors),
        ("runners", &file.runners),
    ] {
        check_list(field, names, MOST_PARTS)?;
        for name in names {
            check_name(field, name)?;
        }
    }
    Ok(())
}

fn check_described(file: &KindFile) -> Checked {
    check_format(file.format)?;
    check_line("name", &file.name, 40)?;
    check_line("description", &file.description, 1024)?;
    ensure(ICONS.split(' ').any(|icon| icon == file.icon), || {
        format!("Orchard has no icon '{}'", file.icon)
    })?;
    if let Some(stages) = &file.stages {
        check_lines("stages", stages, 2..=8, 30)?;
    }
    check_fields("fields", &file.fields, 0..=24)?;
    for field in &file.fields {
        match (&field.options, field.of == Type::Choice) {
            (Some(options), true) => check_lines("options", options, 2..=16, 40)?,
            (None, false) => {}
            _ => return Err(format!("field '{}': only a choice has options", field.id)),
        }
        match (&field.columns, field.of == Type::Table) {
            (Some(columns), true) => {
                check_fields("columns", columns, 1..=8)?;
                ensure(columns.iter().all(is_cell), || {
                    let id = &field.id;
                    format!("table '{id}': a column is a text, number, yes_no, time or link")
                })?;
            }
            (None, false) => {}
            _ => return Err(format!("field '{}': only a table has columns", field.id)),
        }
    }
    check_list("card", &file.card, 3)
}

fn is_cell(column: &Field) -> bool {
    let simple = matches!(
        column.of,
        Type::Text | Type::Number | Type::YesNo | Type::Time | Type::Link
    );
    simple && column.options.is_none() && column.columns.is_none()
}

type Sizes = std::ops::RangeInclusive<usize>;

fn check_fields(name: &str, fields: &[Field], sizes: Sizes) -> Checked {
    let ids: Vec<_> = fields.iter().map(|field| field.id.clone()).collect();
    check_size(name, ids.len(), &sizes)?;
    check_list(name, &ids, *sizes.end())?;
    for field in fields {
        check_kind("id", &field.id)?;
        check_line("label", &field.label, 40)?;
        if let Some(unit) = &field.unit {
            check_line("unit", unit, 12)?;
            ensure(field.of == Type::Number, || {
                format!("field '{}': only a number has a unit", field.id)
            })?;
        }
    }
    Ok(())
}

fn check_lines(name: &str, lines: &[String], sizes: Sizes, longest: usize) -> Checked {
    check_size(name, lines.len(), &sizes)?;
    check_list(name, lines, *sizes.end())?;
    lines
        .iter()
        .try_for_each(|line| check_line(name, line, longest))
}

fn check_size(name: &str, size: usize, sizes: &Sizes) -> Checked {
    ensure(sizes.contains(&size), || {
        format!(
            "{name} has {size} entries, not {} to {}",
            sizes.start(),
            sizes.end()
        )
    })
}

fn check_connector(file: &ConnectorFile) -> Checked {
    check_format(file.format)?;
    check_version(&file.version)?;
    check_line("description", &file.description, 1024)?;
    check_command(&file.command)?;
    check_size("reads", file.reads.len(), &(1..=16))?;
    for reads in &file.reads {
        // Whether a kind with a slash is there is checked against the bundle.
        let named = reads.kind.contains('/') || OWN_KINDS.contains(&&*reads.kind);
        ensure(named, || {
            let own = OWN_KINDS.join(", ");
            format!(
                "kind '{}' is not one of {own} or written bundle/kind",
                reads.kind
            )
        })?;
        check_lines("links", &reads.links, 1..=8, 200)?;
        for link in &reads.links {
            ensure(is_start_of_links(link), || {
                // Without the link, which may hold a password.
                let kind = &reads.kind;
                format!(
                    "a link of '{kind}' must be https://, a plain host and folders, and end with /"
                )
            })?;
        }
    }
    check_size("acts", file.acts.len(), &(0..=1))?;
    let acts = !file.acts.is_empty();
    let reads_flags = file.reads.iter().any(|reads| reads.kind == "feature_flag");
    ensure(!acts || reads_flags, || {
        "set_exposure is only for a connector that reads feature_flag".into()
    })?;
    if let Some(token) = &file.token {
        check_token(token, acts)?;
    }
    ensure((1..=120).contains(&file.time_limit_seconds), || {
        "timeLimitSeconds must be 1 to 120".into()
    })
}

/// Somebody may paste the token itself here, so no refusal repeats anything of what it found.
fn check_token(found: &Value, acts: bool) -> Checked {
    // serde would also fill a struct from a list.
    let token = found.is_object().then(|| Token::deserialize(found));
    let Some(Ok(token)) = token else {
        return Err(TOKEN.into());
    };
    let commands: Vec<_> = [&token.read, &token.act].into_iter().flatten().collect();
    ensure(!commands.is_empty(), || "token is empty".into())?;
    ensure(acts || token.act.is_none(), || {
        "token.act is there, but acts is empty".into()
    })?;
    for command in commands {
        check_size("a token command", command.len(), &(1..=16))?;
        for part in command {
            check_line("a part of a token command", part, 200)?;
        }
        // It runs as the owner, so it is never a program that the bundle brings.
        ensure(!command[0].contains(['/', '\\']), || {
            "a token command must start with the name of an installed program, not with a path"
                .into()
        })?;
    }
    Ok(())
}

fn overlap(a: &str, b: &str) -> bool {
    let (a, b) = (a.to_lowercase(), b.to_lowercase());
    a.starts_with(&b) || b.starts_with(&a)
}

/// Written one way only. The usual port is left out, because no link shows it.
fn is_port(port: &str) -> bool {
    (1..=5).contains(&port.len())
        && port.bytes().all(|b| b.is_ascii_digit())
        && !port.starts_with('0')
        && port != "443"
}

/// Ends with a slash, so that `https://a.example` cannot also mean `https://a.example.org`. The
/// characters leave no way to hide the host, such as an `@`.
fn is_start_of_links(link: &str) -> bool {
    let Some((host, folders)) = (link.strip_prefix("https://")).and_then(|l| l.split_once('/'))
    else {
        return false;
    };
    let (name, port) = match host.split_once(':') {
        Some((name, port)) => (name, Some(port)),
        None => (host, None),
    };
    let edge = |c: char| c.is_ascii_lowercase() || c.is_ascii_digit();
    let folder = |c: char| c.is_ascii_alphanumeric() || "._~-".contains(c);
    let mut parts = folders.split('/').rev();
    name.starts_with(edge)
        && name.ends_with(edge)
        && name.chars().all(|c| edge(c) || c == '.' || c == '-')
        && port.is_none_or(is_port)
        && parts.next() == Some("")
        && parts.all(|part| !matches!(part, "" | "." | "..") && part.chars().all(folder))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_icons_are_those_of_the_contract() {
        let schema = include_str!("../../../contracts/bundle/kind.schema.json");
        let schema: Value = serde_json::from_str(schema).unwrap();
        let icons: Vec<_> = ICONS.split(' ').collect();
        assert_eq!(
            schema["properties"]["icon"]["enum"],
            serde_json::json!(icons)
        );
    }

    #[test]
    fn the_skills_of_orchard_are_those_of_its_pack() {
        let pack = include_str!("../../../packs/orchard/pack.json");
        let pack: Value = serde_json::from_str(pack).unwrap();
        assert_eq!(pack["skills"], serde_json::json!(OWN_SKILLS));
    }

    #[test]
    fn an_address_shows_its_host() {
        for good in ["https://a.test/", "https://a-b.test:8443/i/x_y~1/"] {
            assert!(is_start_of_links(good), "{good}");
        }
        for bad in [
            "https://a.test",
            "https://a.test/i",
            "https://a.test//",
            "https://-a.test/",
            "https://A.test/",
            "https://a.test:/",
            "https://a.test:123456/",
            "https://a.test:8a/",
            "https://b@a.test/",
            "https:///",
            "http://a.test/",
            "https://a.test/?q=/",
            "https://a.test/i/../",
            "https://a.test/./",
            "https://a.test:443/",
            "https://a.test:080/",
        ] {
            assert!(!is_start_of_links(bad), "{bad}");
        }
    }
}
