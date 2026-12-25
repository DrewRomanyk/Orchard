//! For tests that start a program of this workspace. Cargo puts it at `target/debug`, and steps of
//! Cargo beside a test do so again. On a Mac each of them removes it and copies the same bytes there,
//! because Cargo does not link there: <https://github.com/rust-lang/cargo/issues/10060>. Between the
//! two there is none. So each test process takes the program once, under a name that nothing else
//! uses, and right at its start, when Cargo has just put the one there that belongs to it.

use std::{
    env,
    fs::{self, File},
    io::{Error, ErrorKind},
    path::{Path, PathBuf},
    sync::{Mutex, PoisonError},
    thread::sleep,
    time::{Duration, Instant},
};

/// How long a program may be missing. Then Cargo has surely not only replaced it.
const PATIENCE: Duration = Duration::from_secs(10);

/// The folder, and the lock on it that lasts as long as this process.
static OWN: Mutex<Option<(PathBuf, File)>> = Mutex::new(None);

/// Where this process finds `program`, which is what `env!("CARGO_BIN_EXE_…")` says.
pub fn own(program: &str) -> PathBuf {
    // `scripts/rust-tests.mjs` starts each test in a process of its own, and took them once for all.
    let taken = env::var_os("ORCHARD_OWN_PROGRAMS").map(PathBuf::from);
    let taken = taken.map(|all| all.join(Path::new(program).file_name().unwrap()));
    if let Some(taken) = taken.filter(|taken| taken.exists()) {
        return taken;
    }
    let mut own = OWN.lock().unwrap_or_else(PoisonError::into_inner);
    let (folder, _) = own.get_or_insert_with(|| {
        // Beside the program, so that a link can lead to it.
        folder(&Path::new(env!("CARGO_TARGET_TMPDIR")).join("own-programs"))
            .expect("a folder for this test's programs")
    });
    let program = Path::new(program);
    let to = folder.join(program.file_name().unwrap());
    if !to.exists() {
        take(program, &to).unwrap_or_else(|error| panic!("{}: {error}", program.display()));
    }
    to
}

/// A new folder. Nothing runs at the end of a test process, so this also removes what others left.
pub fn folder(all: &Path) -> Result<(PathBuf, File), Error> {
    fs::create_dir_all(all)?;
    let turn = File::create(all.join("turn"))?;
    turn.lock()?;
    for left in fs::read_dir(all)? {
        let left = left?.path();
        // The system lets go of a lock when its process ends.
        if left.is_dir() && File::open(left.join("lock")).is_ok_and(|lock| lock.try_lock().is_ok())
        {
            fs::remove_dir_all(left)?;
        }
    }
    let new = tempfile::Builder::new().prefix("").tempdir_in(all)?.keep();
    let lock = File::create(new.join("lock"))?;
    lock.lock()?;
    Ok((new, lock))
}

/// The program is there whole or not at all.
fn take(program: &Path, to: &Path) -> Result<(), Error> {
    let end = Instant::now() + PATIENCE;
    loop {
        // A link needs no space, and stays when the other name goes. A Mac can end a program that
        // was just linked, and it copies without writing the bytes again.
        let taken = match cfg!(target_os = "macos") {
            true => fs::copy(program, to).map(drop),
            false => fs::hard_link(program, to),
        };
        match taken {
            Err(error) if error.kind() == ErrorKind::NotFound && Instant::now() < end => {
                sleep(Duration::from_millis(5));
            }
            taken => return taken,
        }
    }
}
