//! For tests about what macOS hides. It shows nobody what its own programs have in their environment, except
//! without System Integrity Protection, as on GitHub's Macs (2026-12-29). There such a program shows nothing
//! only if it has nothing.

use std::process::Command;

/// Whether macOS hides nothing of its own programs here. A test then gives them an empty environment. It
/// says so by name, because only a Mac with the protection proves that macOS hides what they really have.
pub fn is_off() -> bool {
    let status = Command::new("/usr/bin/csrutil").arg("status").output();
    let is_off = String::from_utf8_lossy(&status.unwrap().stdout).contains("disabled");
    if is_off {
        println!("Not tried: whether macOS hides its own programs, because its protection is off");
    }
    is_off
}
