//! Lets a test kill the Host at an exact point, the way a power cut would, hold it or let a step fail
//! there, or let time pass. Only debug builds have it.

/// Dies here if `ORCHARD_DIE_AT` names this point. `saved:2` means the second time. Or waits here,
/// see [`hold`].
#[cfg(debug_assertions)]
pub fn point(name: &str) {
    use std::sync::atomic::{AtomicUsize, Ordering};
    hold(name);
    die_soon(name);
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
        die();
    }
}

#[cfg(debug_assertions)]
fn die() -> ! {
    let own = std::process::id().to_string();
    let _ = std::process::Command::new("/bin/kill")
        .args(["-9", &own])
        .status();
    loop {
        std::thread::park();
    }
}

/// `ORCHARD_DIE_SOON` names a file. With `3 12` in it, the Host dies 12 ms after the third point
/// that it comes to from then on, wherever it is by then.
#[cfg(debug_assertions)]
fn die_soon(name: &str) {
    use std::sync::atomic::{AtomicUsize, Ordering};
    static SEEN: AtomicUsize = AtomicUsize::new(0);
    let Some(file) = std::env::var_os("ORCHARD_DIE_SOON") else {
        return;
    };
    let Ok(when) = std::fs::read_to_string(file) else {
        return;
    };
    let (points, wait) = when.split_once(' ').expect("two numbers");
    let seen = SEEN.fetch_add(1, Ordering::SeqCst) + 1;
    if points.parse() == Ok(seen) {
        let wait = std::time::Duration::from_millis(wait.parse().expect("a number"));
        eprintln!("Dying {wait:?} after {name}.");
        std::thread::spawn(move || {
            std::thread::sleep(wait);
            die();
        });
    }
}

/// `ORCHARD_HOLD_AT` is one or more points and a file, as in `asked|saved=/tmp/hold`. Whoever comes to
/// one of them while the file is there moves it into the folder `/tmp/hold.here` and goes on once that
/// folder is gone. Several can wait there at once.
#[cfg(debug_assertions)]
fn hold(name: &str) {
    let held = std::env::var("ORCHARD_HOLD_AT").unwrap_or_default();
    let at = held.split_once('=');
    if let Some((_, file)) = at.filter(|(at, _)| at.split('|').any(|at| at == name)) {
        wait_at(file);
    }
}

#[cfg(debug_assertions)]
fn wait_at(file: &str) {
    use std::sync::atomic::{AtomicUsize, Ordering};
    static CAME: AtomicUsize = AtomicUsize::new(0);
    let here = std::path::PathBuf::from(format!("{file}.here"));
    // A name of its own, or whoever is let go could take the file of the next one for this one.
    let came = CAME.fetch_add(1, Ordering::Relaxed);
    let own = here.join(format!("{}-{came}", std::process::id()));
    // Again if those before were let go just now, and the folder went with them.
    while std::path::Path::new(file).exists() {
        let _ = std::fs::create_dir(&here);
        if std::fs::rename(file, &own).is_ok() {
            // The rest of the Host goes on.
            tokio::task::block_in_place(|| {
                while own.exists() {
                    std::thread::sleep(std::time::Duration::from_millis(10));
                }
            });
            return;
        }
    }
}

#[cfg(all(test, debug_assertions))]
#[test]
fn whoever_is_held_waits_only_for_its_own_end() {
    use std::{fs, thread, time::Duration};
    let place = tempfile::tempdir().unwrap();
    let (file, here) = (place.path().join("hold"), place.path().join("hold.here"));
    let waiting = || fs::read_dir(&here).map_or(0, Iterator::count);
    let come = || {
        let before = waiting();
        fs::write(&file, "").unwrap();
        let file = file.to_str().unwrap().to_owned();
        let one = thread::spawn(move || wait_at(&file));
        let began = std::time::Instant::now();
        while waiting() == before {
            assert!(
                began.elapsed().as_secs() < 10,
                "it took another one's place"
            );
            thread::sleep(Duration::from_millis(1));
        }
        one
    };
    let let_go = |to: &str| fs::rename(&here, place.path().join(to)).unwrap();
    let (first, second) = (come(), come());
    thread::sleep(Duration::from_millis(100));
    assert!(!first.is_finished() && !second.is_finished());

    // The next one comes before those two have looked again.
    let_go("gone");
    let third = come();
    thread::sleep(Duration::from_millis(500));
    assert!(first.is_finished() && second.is_finished());
    assert!(!third.is_finished());
    let_go("gone too");
    third.join().unwrap();
}

#[cfg(not(debug_assertions))]
pub fn point(_: &str) {}

/// Whether what comes next here fails, because `ORCHARD_FAIL_AT` is one or more points and a file, as
/// in `stop recorded|drop recorded=/tmp/fail`. It fails once for each time that the file is there.
#[cfg(debug_assertions)]
pub fn fails(name: &str) -> bool {
    let wanted = std::env::var("ORCHARD_FAIL_AT").unwrap_or_default();
    let Some((at, file)) = wanted.split_once('=') else {
        return false;
    };
    at.split('|').any(|at| at == name) && std::fs::remove_file(file).is_ok()
}

#[cfg(not(debug_assertions))]
pub fn fails(_: &str) -> bool {
    false
}

/// Whether everything that takes a while took it, because `ORCHARD_WAITED` names a file that is there.
#[cfg(debug_assertions)]
pub fn waited() -> bool {
    std::env::var_os("ORCHARD_WAITED").is_some_and(|file| std::path::Path::new(&file).exists())
}

#[cfg(not(debug_assertions))]
pub fn waited() -> bool {
    false
}

/// Another limit for a slow repository. `ORCHARD_PATIENCE` names a file with the milliseconds, once
/// it is there.
#[cfg(debug_assertions)]
pub fn patience() -> Option<std::time::Duration> {
    let file = std::env::var_os("ORCHARD_PATIENCE")?;
    let limit = std::fs::read_to_string(file).ok()?;
    limit.parse().ok().map(std::time::Duration::from_millis)
}

#[cfg(not(debug_assertions))]
pub fn patience() -> Option<std::time::Duration> {
    None
}

/// `real`, or what `ORCHARD_LIMITS` has under this name in milliseconds, as in
/// `look around=1000|last words=3000`. So a test need not wait as long as an owner does.
#[cfg(debug_assertions)]
pub fn limit(name: &str, real: std::time::Duration) -> std::time::Duration {
    let others = std::env::var("ORCHARD_LIMITS").unwrap_or_default();
    let mut others = others.split('|').filter_map(|one| one.split_once('='));
    let other = others.find(|(its, _)| *its == name);
    other.map_or(real, |(_, limit)| {
        std::time::Duration::from_millis(limit.parse().expect("milliseconds"))
    })
}

#[cfg(not(debug_assertions))]
pub fn limit(_: &str, real: std::time::Duration) -> std::time::Duration {
    real
}

/// The disk as `ORCHARD_DISK` plays it: how much is free and how much there is at all, in millions of
/// bytes, as in `3100 500000`, or a file that says so. The real one if there is neither.
#[cfg(debug_assertions)]
pub fn disk(real: orchard_core::room::Disk) -> orchard_core::room::Disk {
    let Ok(played) = std::env::var("ORCHARD_DISK") else {
        return real;
    };
    let played = std::fs::read_to_string(&played).unwrap_or(played);
    let number = |text: &str| text.parse::<u64>().ok();
    let numbers = played.trim().split_once(' ');
    let numbers = numbers.and_then(|(free, whole)| Some((number(free)?, number(whole)?)));
    numbers.map_or(real, |(free, whole)| orchard_core::room::Disk {
        free: free * orchard_core::room::MB,
        whole: whole * orchard_core::room::MB,
    })
}

#[cfg(not(debug_assertions))]
pub fn disk(real: orchard_core::room::Disk) -> orchard_core::room::Disk {
    real
}

/// Whether agents start in closed rooms already, because `ORCHARD_OPENS_ROOMS` is set. Goes once every
/// owner can start one.
pub fn opens_rooms() -> bool {
    is_tried("ORCHARD_OPENS_ROOMS")
}

/// Whether a Claude Code at work gets the owner's words, because `ORCHARD_STEERS_CLAUDE` is set. Goes once a
/// real run has shown that they reach it.
pub fn steers_claude() -> bool {
    is_tried("ORCHARD_STEERS_CLAUDE")
}

/// The only gate for what no release may do yet.
fn is_tried(name: &str) -> bool {
    opens(cfg!(debug_assertions), std::env::var_os(name).is_some())
}

fn opens(is_debug: bool, is_set: bool) -> bool {
    is_debug && is_set
}

#[cfg(test)]
#[test]
fn only_a_debug_build_opens_rooms() {
    assert!(opens(true, true) && !opens(true, false));
    assert!(!opens(false, true) && !opens(false, false));
}

/// Whether nobody finds this server now, as when the name service is down. `ORCHARD_LOST` names a file
/// with such servers, one in a line.
#[cfg(debug_assertions)]
pub fn is_lost(server: &str) -> bool {
    let lost = std::env::var_os("ORCHARD_LOST").and_then(|file| std::fs::read_to_string(file).ok());
    lost.is_some_and(|lost| lost.lines().any(|one| one == server))
}

#[cfg(not(debug_assertions))]
pub fn is_lost(_: &str) -> bool {
    false
}

/// The search for a server gets no answer while the file that `ORCHARD_HANGS` names has it in a line.
#[cfg(debug_assertions)]
pub fn hangs(server: &str) {
    let Some(file) = std::env::var_os("ORCHARD_HANGS") else {
        return;
    };
    let is_there = |names: String| names.lines().any(|one| one == server);
    while std::fs::read_to_string(&file).is_ok_and(is_there) {
        std::thread::sleep(std::time::Duration::from_millis(50));
    }
}

#[cfg(not(debug_assertions))]
pub fn hangs(_: &str) {}

/// Whether what a tool said is old at once, because `ORCHARD_ANSWERS_AGE` is set.
#[cfg(debug_assertions)]
pub fn answers_age() -> bool {
    std::env::var_os("ORCHARD_ANSWERS_AGE").is_some()
}

#[cfg(not(debug_assertions))]
pub fn answers_age() -> bool {
    false
}
