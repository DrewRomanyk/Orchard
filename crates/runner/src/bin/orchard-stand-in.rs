//! For tests. The `orchard` program can have it as a subcommand.

use std::process::ExitCode;

fn main() -> ExitCode {
    orchard_runner::stand_in::main()
}
