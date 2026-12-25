use std::{
    ffi::OsString,
    path::{Path, PathBuf},
};

use serde::Deserialize;

use crate::{
    Checked, Invalid, Loaded, check_format, check_line, check_list, check_name, check_version,
    ensure,
    extension::{check_command, command},
    files::{FINDER, Folder, GIT},
    load_all, object_of_this_format,
    program::search_path,
};

const FILE: &str = "runner.json";
/// So many files and bytes a plugin may have. Orchard reads all of them before each start.
const FILES: usize = 1000;
const BYTES: usize = 10 * 1024 * 1024;

/// A program that starts agents, as `contracts/runner` describes it. Loading one runs nothing.
/// Unlike an extension it can need the owner's sign-ins, so the owner has to agree to it first.
#[derive(Clone, Debug)]
pub struct RunnerPlugin {
    pub name: String,
    pub version: String,
    pub description: String,
    /// The names of the owner's variables that it gets. For the owner to see before it runs.
    pub environment: Vec<String>,
    command: Vec<String>,
    sign_in: Option<Vec<String>>,
    folder: Folder,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RunnerFile {
    format: u32,
    name: String,
    version: String,
    description: String,
    command: Vec<String>,
    #[serde(default, rename = "signIn", deserialize_with = "there")]
    sign_in: Option<Vec<String>>,
    environment: Vec<String>,
}

/// It can be left out, but `null` is no list.
fn there<'de, D: serde::Deserializer<'de>>(from: D) -> Result<Option<Vec<String>>, D::Error> {
    Vec::deserialize(from).map(Some)
}

pub fn load_runners(folders: &[PathBuf]) -> Loaded<RunnerPlugin> {
    load_all(folders, RunnerPlugin::load, |plugin| &plugin.name)
}

impl RunnerPlugin {
    pub fn load(folder: &Path) -> Result<Self, Invalid> {
        Self::read(Folder::open(folder)?)
    }

    pub(crate) fn read(folder: Folder) -> Result<Self, Invalid> {
        let file: RunnerFile = object_of_this_format(&folder.text(FILE)?)
            .and_then(|file| check(&file).map(|()| file))
            .map_err(|why| folder.invalid(FILE, why))?;
        let plugin = Self {
            name: file.name,
            version: file.version,
            description: file.description,
            environment: file.environment,
            command: file.command,
            sign_in: file.sign_in,
            folder,
        };
        plugin.command()?;
        plugin.sign_in()?;
        Ok(plugin)
    }

    pub fn folder(&self) -> &Path {
        self.folder.path()
    }

    /// The program with its arguments, and its own files in full. Ask again before each start,
    /// because this looks whether they are still there. It is no protection against somebody who
    /// can write to the folder.
    pub fn command(&self) -> Result<Vec<OsString>, Invalid> {
        command(&self.folder, &self.command)
    }

    /// Everything in its folder, to tell whether that is still what somebody looked at.
    pub fn files(&self) -> Result<Vec<(PathBuf, Vec<u8>)>, Invalid> {
        self.folder.all(FILES, BYTES)
    }

    /// What the owner runs by hand to sign it in, if it has such a program.
    pub fn sign_in(&self) -> Result<Option<Vec<OsString>>, Invalid> {
        let sign_in = self.sign_in.as_ref();
        sign_in
            .map(|parts| command(&self.folder, parts))
            .transpose()
    }

    /// Its environment: `path` without relative entries, and what it names. `own` looks up
    /// a variable of the owner. One that is not set is left out.
    pub fn env(
        &self,
        path: &str,
        own: impl Fn(&str) -> Option<String>,
    ) -> Result<Vec<(String, String)>, Invalid> {
        let path = search_path(path).map_err(|why| self.folder.invalid(FILE, why))?;
        let named = self.environment.iter();
        let named = named.filter_map(|name| Some((name.clone(), own(name)?)));
        Ok(named.chain([("PATH".into(), path)]).collect())
    }
}

/// Whether it could name something that [`Folder::all`] leaves out, wherever that stands.
pub(crate) fn names_left_out(part: &str) -> bool {
    let part = part.to_ascii_lowercase();
    [GIT, FINDER]
        .iter()
        .any(|out| part.contains(&out.to_ascii_lowercase()))
}

fn check(file: &RunnerFile) -> Checked {
    check_format(file.format)?;
    check_name("name", &file.name)?;
    check_version(&file.version)?;
    check_line("description", &file.description, 1024)?;
    check_command(&file.command)?;
    file.sign_in.as_deref().map_or(Ok(()), check_command)?;
    let mut parts = file.command.iter().chain(file.sign_in.iter().flatten());
    ensure(!parts.any(|part| names_left_out(part)), || {
        format!("command and signIn may not name {GIT} or {FINDER}")
    })?;
    check_list("environment", &file.environment, 16)?;
    let allowed = |b: u8| b.is_ascii_uppercase() || b.is_ascii_digit() || b == b'_';
    let fits = |name: &&String| {
        let starts = name.starts_with(|c: char| c.is_ascii_uppercase());
        let taken = *name == "PATH" || name.starts_with("ORCHARD_");
        starts && name.len() <= 64 && name.bytes().all(allowed) && !taken
    };
    // Without what it found, because somebody may have written `TOKEN=` and the value.
    ensure(file.environment.iter().all(|name| fits(&name)), || {
        "environment may hold only names such as HOME, without a value, and never PATH or one of Orchard's own".into()
    })
}
