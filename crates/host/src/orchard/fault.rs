//! Lets a test kill the Host at an exact point, the way a power cut would, or let time pass. Only
//! debug builds have it.

/// Dies here if `ORCHARD_DIE_AT` names this point. `saved:2` means the second time.
#[cfg(debug_assertions)]
pub fn point(name: &str) {
    use std::{
        process::Command,
        sync::atomic::{AtomicUsize, Ordering},
    };
    static SEEN: AtomicUsize = AtomicUsize::new(0);
    let Ok(wanted) = std::env::var("ORCHARD_DIE_AT") else {
        return;
    };
    let (wanted, times) = wanted.split_once(':').unwrap_or((&wanted, "1"));
    if wanted != name {
        return;
    }
    let seen = SEEN.fetch_add(1, Ordering::SeqCst) + 1;
    if times.parse() == Ok(seen) {
        eprintln!("Dying at {name}.");
        let own = std::process::id().to_string();
        let _ = Command::new("/bin/kill").args(["-9", &own]).status();
        loop {
            std::thread::park();
        }
    }
}

#[cfg(not(debug_assertions))]
pub fn point(_: &str) {}

/// Whether what a tool said is old at once, because `ORCHARD_ANSWERS_AGE` is set.
#[cfg(debug_assertions)]
pub fn answers_age() -> bool {
    std::env::var_os("ORCHARD_ANSWERS_AGE").is_some()
}

#[cfg(not(debug_assertions))]
pub fn answers_age() -> bool {
    false
}
