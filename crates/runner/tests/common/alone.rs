//! For a test about a guard that somebody killed. Orchard then waits for every process that may be
//! left of the run, and cannot tell it from others that began later, such as another test's or a
//! new terminal of the owner. So the test runs once more where it sees only processes of its own.

use std::{
    env,
    process::{Command, Stdio},
};

use orchard_runner::Sandbox;

const INSIDE: &str = "ORCHARD_TEST_ALONE";

/// Whether this is the inner one, which does the work. The outer one has seen it pass then, and
/// has nothing left to do. `test` is the full name. Everything that the inner one left ends with it.
pub fn is_alone(test: &str) -> bool {
    if env::var_os(INSIDE).is_some() {
        return true;
    }
    let private = tempfile::tempdir().unwrap();
    let sandbox = Sandbox::try_out(private.path()).unwrap();
    let output = Command::new(sandbox.program)
        .args(["--unshare-user", "--unshare-pid", "--die-with-parent"])
        .args(["--dev-bind", "/", "/", "--proc", "/proc", "--"])
        .arg(env::current_exe().unwrap())
        .args(["--exact", test, "--nocapture"])
        .env(INSIDE, "1")
        .stdin(Stdio::null())
        .output()
        .unwrap();
    let said = String::from_utf8_lossy(&output.stdout);
    let why = String::from_utf8_lossy(&output.stderr);
    // A wrong name would pass too, with no test at all.
    let passed = output.status.success() && said.contains("test result: ok. 1 passed");
    assert!(passed, "{said}\n{why}");
    false
}
