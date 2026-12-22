//! Runs the guard on its own, for tests. The `orchard` program has it as a subcommand.

use std::process::ExitCode;

fn main() -> ExitCode {
    orchard_runner::guard::main()
}
