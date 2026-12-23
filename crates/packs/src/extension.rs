use std::{
    ffi::OsString,
    path::{Path, PathBuf},
    time::Duration,
};

use orchard_core::delivery::{Content, written_by_a_person};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::{
    Checked, FORMAT, Invalid, Loaded, check_format, check_line, check_list, check_name,
    check_version, ensure, files::Folder, load_all, named, object,
};

const MOST_ITEMS: usize = 64;
const LONGEST_REQUEST: usize = 256 * 1024;

#[derive(Clone, Debug)]
pub struct Extension {
    pub name: String,
    pub version: String,
    pub description: String,
    /// As written. A part that starts with `./` is a file in the extension's own folder.
    pub command: Vec<String>,
    /// The type of artifact it looks at.
    pub observes: String,
    /// The only event kinds it may report.
    pub reports: Vec<String>,
    pub time_limit: Duration,
    folder: Folder,
}

/// What the Host asks. The extension may report about these items and nothing else.
#[derive(Clone, Debug, Serialize)]
pub struct Request {
    /// The revision to look at. Every report is about this one, so a report names none.
    pub revision: String,
    pub items: Vec<Item>,
}

#[derive(Clone, Debug, Serialize)]
pub struct Item {
    pub name: String,
    /// Whatever this extension's own documentation asks for.
    pub input: Value,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ExtensionFile {
    format: u32,
    name: String,
    version: String,
    description: String,
    command: Vec<String>,
    observes: String,
    reports: Vec<String>,
    time_limit_seconds: u64,
}

/// Waits for a connector, like `stack-watch`. The Host so far loads only `run-checks`, by itself.
pub fn load_extensions(folders: &[PathBuf]) -> Loaded<Extension> {
    load_all(folders, Extension::load, |extension| &extension.name)
}

impl Extension {
    /// Where its files are. A sandbox has to let the program read this.
    pub fn folder(&self) -> &Path {
        self.folder.path()
    }

    pub fn load(folder: &Path) -> Result<Self, Invalid> {
        Self::read(Folder::open(folder)?)
    }

    pub(crate) fn read(folder: Folder) -> Result<Self, Invalid> {
        let file: ExtensionFile = object(&folder.text("extension.json")?)
            .and_then(|file| check_extension(&file).map(|()| file))
            .map_err(|why| folder.invalid("extension.json", why))?;
        let extension = Self {
            name: file.name,
            version: file.version,
            description: file.description,
            command: file.command,
            observes: file.observes,
            reports: file.reports,
            time_limit: Duration::from_secs(file.time_limit_seconds),
            folder,
        };
        extension.program()?;
        Ok(extension)
    }

    /// The command with the extension's own files in full. Checked again before every run.
    pub(crate) fn program(&self) -> Result<Vec<OsString>, Invalid> {
        command(&self.folder, &self.command)
    }
}

pub(crate) fn command(folder: &Folder, parts: &[String]) -> Result<Vec<OsString>, Invalid> {
    let part = |part: &String| match part.strip_prefix("./") {
        Some(inside) => folder.file(inside).map(Into::into),
        None => Ok(part.into()),
    };
    parts.iter().map(part).collect()
}

impl Request {
    pub(crate) fn to_json(&self) -> Result<String, String> {
        ensure(is_revision(&self.revision), || {
            format!("{:?} is not a revision", self.revision)
        })?;
        ensure(!self.items.is_empty(), || "the request has no items".into())?;
        let names: Vec<_> = self.items.iter().map(|item| item.name.clone()).collect();
        check_list("the request", &names, MOST_ITEMS)?;
        for name in &names {
            check_line("an item's name", name, 100)?;
        }
        let json = serde_json::json!({
            "format": FORMAT, "revision": self.revision, "items": self.items,
        });
        let json = json.to_string() + "\n";
        ensure(json.len() <= LONGEST_REQUEST, || {
            "the request is too large".into()
        })?;
        Ok(json)
    }
}

fn check_extension(file: &ExtensionFile) -> Checked {
    check_format(file.format)?;
    check_name("name", &file.name)?;
    check_version(&file.version)?;
    check_line("description", &file.description, 1024)?;
    check_command(&file.command)?;
    check_kind("observes", &file.observes)?;
    ensure(!file.reports.is_empty(), || "reports is empty".into())?;
    check_list("reports", &file.reports, 16)?;
    for kind in &file.reports {
        check_kind("reports", kind)?;
        ensure(!is_reserved(kind), || {
            format!("reports '{kind}', which only Orchard may establish")
        })?;
    }
    ensure((1..=3600).contains(&file.time_limit_seconds), || {
        "timeLimitSeconds must be 1 to 3600".into()
    })
}

pub(crate) fn check_command(command: &[String]) -> Checked {
    ensure((1..=16).contains(&command.len()), || {
        "command must have 1 to 16 parts".into()
    })?;
    for (at, part) in command.iter().enumerate() {
        check_line("a part of command", part, 200)?;
        let path = part.contains(['/', '\\']);
        let inside = part.strip_prefix("./").unwrap_or_default();
        let plain = |step: &str| !matches!(step, "" | "." | "..") && !step.contains('\\');
        // Only where it stands, because somebody may have put a secret there.
        ensure(!path || inside.split('/').all(plain), || {
            let at = at + 1;
            format!(
                "part {at} of command is a path. Only files that stay inside this folder, written \
                 ./name"
            )
        })?;
    }
    Ok(())
}

pub(crate) fn check_kind(field: &str, kind: &str) -> Checked {
    let allowed = |b: u8| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_';
    let fits = kind.len() <= 64 && kind.starts_with(|c: char| c.is_ascii_lowercase());
    ensure(fits && kind.bytes().all(allowed), || {
        let kind = named(kind, "");
        format!("{field}{kind} must be 1 to 64 lowercase letters, digits or underscores")
    })
}

/// Kinds that reach a worker without a decision, or that name a person. A check result is the
/// one fact an extension may report, and it needs a value to be one.
fn is_reserved(kind: &str) -> bool {
    written_by_a_person(kind) || is_fact(kind, "")
}

fn is_revision(text: &str) -> bool {
    !text.is_empty() && is_fact("merged", text)
}

fn is_fact(kind: &str, revision: &str) -> bool {
    let bare = Content {
        kind,
        revision,
        key: "",
        value: "",
    };
    bare.states_a_fact()
}
