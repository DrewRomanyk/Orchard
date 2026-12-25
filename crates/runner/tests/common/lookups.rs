//! For a test about names that nobody may look up. Not finding one proves little, because an answer
//! can also be ignored. So the test runs once more, and the function that finds names writes down
//! each one that it is asked for.

use std::{
    env, fs,
    path::PathBuf,
    process::{Command, Stdio},
};

const FILE: &str = "ORCHARD_TEST_LOOKUPS";

const NOTES: &str = r#"
#define _GNU_SOURCE
#include <dlfcn.h>
#include <netdb.h>
#include <stdio.h>
#include <stdlib.h>
typedef int find(const char *, const char *, const struct addrinfo *, struct addrinfo **);
int getaddrinfo(const char *name, const char *port, const struct addrinfo *how, struct addrinfo **all) {
    const char *file = getenv("ORCHARD_TEST_LOOKUPS");
    FILE *to = file && name ? fopen(file, "a") : NULL;
    if (to) { fprintf(to, "%s\n", name); fclose(to); }
    return ((find *)dlsym(RTLD_NEXT, "getaddrinfo"))(name, port, how, all);
}
"#;

/// The names that this process looked up.
pub struct Lookups(PathBuf);

impl Lookups {
    pub fn all(&self) -> Vec<String> {
        let all = fs::read_to_string(&self.0).unwrap_or_default();
        all.lines().map(Into::into).collect()
    }
}

/// `None` in the outer process, which has seen the inner one pass then. `test` is the full name.
pub fn noted(test: &str) -> Option<Lookups> {
    if let Some(file) = env::var_os(FILE) {
        return Some(Lookups(file.into()));
    }
    let dir = tempfile::tempdir().unwrap();
    let (code, shim) = (dir.path().join("notes.c"), dir.path().join("notes.so"));
    fs::write(&code, NOTES).unwrap();
    let made = Command::new("cc")
        .args(["-shared", "-fPIC", "-o"])
        .args([&shim, &code])
        .arg("-ldl")
        .status();
    assert!(made.unwrap().success());
    let output = Command::new(env::current_exe().unwrap())
        .args(["--exact", test, "--nocapture"])
        .env("LD_PRELOAD", shim)
        .env(FILE, dir.path().join("names"))
        .stdin(Stdio::null())
        .output()
        .unwrap();
    let said = String::from_utf8_lossy(&output.stdout);
    let why = String::from_utf8_lossy(&output.stderr);
    // A wrong name would pass too, with no test at all.
    let passed = output.status.success() && said.contains("test result: ok. 1 passed");
    assert!(passed, "{said}\n{why}");
    None
}
