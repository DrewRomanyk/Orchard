//! For tests that write a program and then start it. Linux starts no file that anybody has open for
//! writing: "Text file busy". If the test's own process wrote it, so has each program that another
//! thread starts in that moment, until it runs. So always another process writes it.
#![allow(dead_code)] // Not every test needs both.

use std::{
    fs,
    path::{Path, PathBuf},
    process::Command,
    thread,
};

/// The program is there whole or not at all, also in the place of an older one.
pub fn write_program(path: &Path, text: &str) {
    let written = beside(path, "text");
    fs::write(&written, text).unwrap();
    copy_program(&written, path);
    fs::remove_file(written).unwrap();
}

/// The same with what is in another file.
pub fn copy_program(from: &Path, to: &Path) {
    let new = beside(to, "new");
    let mut install = Command::new("/usr/bin/install");
    let done = install.args(["-m", "755"]).arg(from).arg(&new).status();
    assert!(done.unwrap().success(), "{}", to.display());
    fs::rename(new, to).unwrap();
}

/// A name that no other thread uses.
fn beside(path: &Path, what: &str) -> PathBuf {
    let mut name = path.file_name().unwrap().to_owned();
    name.push(format!(".{:?}.{what}", thread::current().id()));
    path.with_file_name(name)
}
