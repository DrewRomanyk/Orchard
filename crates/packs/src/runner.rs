use std::{
    ffi::OsString,
    path::{Path, PathBuf},
};

use serde::Deserialize;

use crate::{
    Checked, Invalid, Loaded, check_format, check_line, check_list, check_name, check_version,
    ensure,
    extension::{check_command, command},
    files::Folder,
    load_all, object_of_this_format,
    run::search_path,
};

const FILE: &str = "runner.json";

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
    environment: Vec<String>,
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
            folder,
        };
        plugin.command()?;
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

fn check(file: &RunnerFile) -> Checked {
    check_format(file.format)?;
    check_name("name", &file.name)?;
    check_version(&file.version)?;
    check_line("description", &file.description, 1024)?;
    check_command(&file.command)?;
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
