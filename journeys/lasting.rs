//! A folder outside of every temporary one. Orchard starts no real tool while its data is in one of
//! those, because the workers of some tools may write there.

use std::{env, fs};

use tempfile::{Builder, TempDir};

/// It goes with the test. `prefix` is how its name begins.
pub fn lasting_folder(prefix: &str) -> TempDir {
    let place = env::home_dir().unwrap().join(".cache/orchard-tests");
    fs::create_dir_all(&place).unwrap();
    Builder::new().prefix(prefix).tempdir_in(place).unwrap()
}
