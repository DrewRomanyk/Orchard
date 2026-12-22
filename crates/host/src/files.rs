use std::{
    borrow::Cow,
    collections::BTreeMap,
    fs, io,
    path::{Path, PathBuf},
};

use axum::{
    http::{StatusCode, header::CONTENT_TYPE},
    response::{IntoResponse, Response},
};

use crate::types::{Problem, Refusal};

/// The client's files, all in memory. A request only looks up a name in this list, so no path in
/// it can reach the disk.
pub struct Files(BTreeMap<String, Cow<'static, [u8]>>);

mod built_in {
    include!(concat!(env!("OUT_DIR"), "/web.rs"));
}

impl Files {
    /// From inside the program in a release build. Otherwise from `web/dist` in this checkout.
    pub fn standard() -> io::Result<Self> {
        if cfg!(debug_assertions) && built_in::FILES.is_empty() {
            return Self::read(Path::new(concat!(
                env!("CARGO_MANIFEST_DIR"),
                "/../../web/dist"
            )));
        }
        let files = built_in::FILES.iter();
        Ok(Self(
            files
                .map(|(name, bytes)| ((*name).into(), Cow::Borrowed(*bytes)))
                .collect(),
        ))
    }

    /// Read a folder once. Links are left out, because they could point anywhere. A folder that
    /// does not exist has no files.
    pub fn read(folder: &Path) -> io::Result<Self> {
        let mut files = BTreeMap::new();
        let mut folders = vec![(folder.to_path_buf(), String::new())];
        while let Some((folder, prefix)) = folders.pop() {
            for (path, name, is_folder) in entries(&folder)? {
                let name = format!("{prefix}/{name}");
                if is_folder {
                    folders.push((path, name));
                } else {
                    files.insert(name, fs::read(path)?.into());
                }
            }
        }
        Ok(Self(files))
    }

    /// The client chooses its page itself, so an address that is no file gets the index.
    pub fn answer(&self, path: &str) -> Response {
        let page = !path.contains(['.', '%', '\\']);
        let name = if page { "/index.html" } else { path };
        match self.0.get_key_value(name) {
            Some((name, bytes)) => ([(CONTENT_TYPE, kind(name))], bytes.clone()).into_response(),
            None if page => (
                StatusCode::NOT_FOUND,
                "Orchard is running, but its web client is not built. Run the build in web/ and \
                 start Orchard again.",
            )
                .into_response(),
            None => Refusal::new(Problem::NotFound, "There is no such file.").into_response(),
        }
    }
}

fn entries(folder: &Path) -> io::Result<Vec<(PathBuf, String, bool)>> {
    let entries = match fs::read_dir(folder) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(vec![]),
        entries => entries?,
    };
    let mut found = vec![];
    for entry in entries {
        let entry = entry?;
        let kind = entry.file_type()?;
        if let Ok(name) = entry.file_name().into_string()
            && !kind.is_symlink()
        {
            found.push((entry.path(), name, kind.is_dir()));
        }
    }
    Ok(found)
}

fn kind(name: &str) -> &'static str {
    match name.rsplit_once('.').map_or("", |(_, ending)| ending) {
        "html" => "text/html; charset=utf-8",
        "js" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" | "map" => "application/json",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "ico" => "image/x-icon",
        "woff2" => "font/woff2",
        "txt" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}
