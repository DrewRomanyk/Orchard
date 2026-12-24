//! Runs the first program of a room on its own, for tests. The `orchard` program has it as a
//! subcommand.

use std::process::ExitCode;

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    orchard_runner::in_room::main(&args)
}
