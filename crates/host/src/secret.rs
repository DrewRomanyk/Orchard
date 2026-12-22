use std::{
    fmt::Write,
    time::{Duration, Instant, SystemTime},
};

use sha2::{Digest, Sha256};

/// `N` random bytes from the system in lowercase hex.
pub fn random<const N: usize>() -> String {
    let mut bytes = [0; N];
    getrandom::fill(&mut bytes).expect("the system has no randomness");
    hex(&bytes)
}

/// Secrets are kept and compared as their SHA-256, so neither memory nor timing shows them.
pub fn hash(secret: &str) -> String {
    hex(&Sha256::digest(secret.as_bytes()))
}

fn hex(bytes: &[u8]) -> String {
    let mut text = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        write!(text, "{byte:02x}").expect("writing to a string cannot fail");
    }
    text
}

/// Passes at the earlier of two clocks. The steady one cannot be set back but stops while a Mac
/// sleeps. The other one keeps going.
#[derive(Clone, Copy, Debug)]
pub struct Deadline(Instant, SystemTime);

impl Deadline {
    pub fn after(time: Duration) -> Self {
        Self(Instant::now() + time, SystemTime::now() + time)
    }

    pub fn passed(&self) -> bool {
        Instant::now() >= self.0 || SystemTime::now() >= self.1
    }
}
