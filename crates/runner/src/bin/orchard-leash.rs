//! For tests. The `orchard` program has it as a subcommand.

use std::process::ExitCode;

use orchard_runner::limits;

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match args.split_first() {
        Some((word, rest)) if word == limits::LIMITED => limits::main(rest),
        #[cfg(target_os = "macos")]
        Some((word, rest)) if word == "orphan" => {
            let (done, inside) = rest.split_first().unwrap();
            let deadline = std::time::Instant::now() + std::time::Duration::from_secs(10);
            while std::os::unix::process::parent_id() != 1 {
                assert!(std::time::Instant::now() < deadline, "the parent stayed");
                std::thread::sleep(std::time::Duration::from_millis(10));
            }
            let status = orchard_runner::leash::main(inside);
            if status != ExitCode::from(143) {
                eprintln!("expected a stop, got {status:?}");
            }
            std::fs::write(done, "").unwrap();
            status
        }
        _ => orchard_runner::leash::main(&args),
    }
}
