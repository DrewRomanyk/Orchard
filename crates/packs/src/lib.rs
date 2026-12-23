//! Reads packs and extensions from folders the caller names, and runs an extension.
//!
//! A pack only distributes text. An extension is a program with no authority: it reports, and
//! the Host decides what a report means. The formats are in `contracts/pack` and
//! `contracts/extension`. A bundle, in `contracts/bundle`, brings such parts from a private
//! folder. Only its packs are used so far.

mod bundle;
mod extension;
mod files;
mod group;
mod open;
mod pack;
mod run;

pub use bundle::{Bundle, Later, Part, load_bundle, load_bundles};
pub use extension::{Extension, Item, Request, load_extensions};
pub use pack::{Pack, Phase, Skill, Snapshot, Workflow, load_packs};
pub use run::{CHECK_CHANGED, Job, Observation, Problem, Report, Why};

use std::{
    collections::BTreeSet,
    fmt,
    path::{Path, PathBuf},
};

use serde::{Deserialize, Deserializer, de::DeserializeOwned};

/// Why a folder was refused, for the person who wrote it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Invalid {
    pub path: PathBuf,
    pub why: String,
}

impl Invalid {
    /// The reason can repeat words of the file, which JSON lets hide a control character. It is
    /// shown in a terminal and on the page, so such characters become visible here.
    fn new(path: &Path, why: &str) -> Self {
        let shown = |c: char| match is_unsafe(c) {
            true => c.escape_unicode().to_string(),
            false => c.into(),
        };
        Self {
            path: path.into(),
            why: why.chars().map(shown).collect(),
        }
    }
}

impl fmt::Display for Invalid {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}: {}", self.path.display(), self.why)
    }
}

impl std::error::Error for Invalid {}

/// One bad folder does not take the others down. It is refused as a whole.
#[derive(Debug)]
pub struct Loaded<T> {
    pub ready: Vec<T>,
    pub refused: Vec<Invalid>,
}

/// If two folders claim one name, the first keeps it. The caller's order decides.
fn load_all<T>(
    folders: &[PathBuf],
    load: impl Fn(&std::path::Path) -> Result<T, Invalid>,
    name: impl Fn(&T) -> &str,
) -> Loaded<T> {
    let (mut ready, mut refused) = (Vec::new(), Vec::new());
    for folder in folders {
        match load(folder) {
            Err(invalid) => refused.push(invalid),
            Ok(new) if ready.iter().any(|old| name(old) == name(&new)) => refused.push(Invalid {
                path: folder.clone(),
                why: format!("another folder already provides \"{}\"", name(&new)),
            }),
            Ok(new) => ready.push(new),
        }
    }
    Loaded { ready, refused }
}

type Checked = Result<(), String>;

const FORMAT: u32 = 1;

fn object<T: DeserializeOwned>(text: &str) -> Result<T, String> {
    // serde would also fill a struct from a list.
    if !text.trim_start().starts_with('{') {
        return Err("must be one JSON object".into());
    }
    serde_json::from_str(text).map_err(|error| error.to_string())
}

/// An optional field is left out or has a value. serde would also take an explicit null.
fn not_null<'de, D, T>(field: D) -> Result<Option<T>, D::Error>
where
    D: Deserializer<'de>,
    T: Deserialize<'de>,
{
    T::deserialize(field).map(Some)
}

fn check_format(format: u32) -> Checked {
    ensure(format == FORMAT, || {
        format!("format {format} is not supported, use {FORMAT}")
    })
}

/// Lowercase letters, digits and hyphens. A name is also a folder, so this keeps it from
/// being a path.
fn check_name(field: &str, name: &str) -> Checked {
    let allowed = |b: u8| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-';
    let fits = name.len() <= 64 && name.starts_with(|c: char| c.is_ascii_lowercase());
    ensure(fits && name.bytes().all(allowed), || {
        format!("{field} {name:?} must be 1 to 64 lowercase letters, digits or hyphens")
    })
}

fn check_version(version: &str) -> Checked {
    let number = |part: &str| {
        (1..=5).contains(&part.len())
            && part.bytes().all(|b| b.is_ascii_digit())
            && (part == "0" || !part.starts_with('0'))
    };
    let parts: Vec<_> = version.split('.').collect();
    ensure(parts.len() == 3 && parts.into_iter().all(number), || {
        format!("version {version:?} must look like 1.2.3")
    })
}

/// One line of text for a person or a worker.
fn check_line(field: &str, text: &str, longest: usize) -> Checked {
    ensure(!text.trim().is_empty(), || format!("{field} is empty"))?;
    ensure(text.chars().count() <= longest, || {
        format!("{field} is longer than {longest} characters")
    })?;
    ensure(text.trim() == text, || {
        format!("{field} starts or ends with a space")
    })?;
    ensure(!text.contains(is_unsafe), || {
        format!(
            "{field} has a line break, a control character, a hidden character or a direction mark"
        )
    })
}

/// Can make text look like something it is not, or steer a terminal.
fn is_unsafe(c: char) -> bool {
    c.is_control()
        || matches!(
            c,
            '\u{ad}' | '\u{180e}' | '\u{200b}' | '\u{2060}'..='\u{2064}' | '\u{feff}'
        )
        || matches!(
            c,
            '\u{61c}' | '\u{200e}' | '\u{200f}' | '\u{2028}'..='\u{202e}'
        )
        || matches!(c, '\u{2066}'..='\u{2069}')
}

/// Nobody should have to tell two names apart by their capitals.
fn same_name(a: &str, b: &str) -> bool {
    a.to_lowercase() == b.to_lowercase()
}

fn check_list(field: &str, list: &[String], most: usize) -> Checked {
    ensure(list.len() <= most, || {
        format!("{field} has more than {most} entries")
    })?;
    let mut seen = BTreeSet::new();
    match list.iter().find(|entry| !seen.insert(entry.to_lowercase())) {
        Some(twice) => Err(format!("{field} lists {twice:?} twice")),
        None => Ok(()),
    }
}

fn ensure(holds: bool, why: impl FnOnce() -> String) -> Checked {
    if holds { Ok(()) } else { Err(why()) }
}
