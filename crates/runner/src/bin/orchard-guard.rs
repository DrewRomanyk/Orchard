//! Runs the guard on its own, for tests. The `orchard` program has it as a subcommand.

use std::process::ExitCode;

use orchard_runner::limits;

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match args.split_first() {
        Some((word, rest)) if word == limits::LIMITED => limits::main(rest),
        _ => orchard_runner::guard::main(&args),
    }
}
