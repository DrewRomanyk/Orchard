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

/// `None` unless it is lowercase hex.
pub fn from_hex(text: &str) -> Option<Vec<u8>> {
    let digit = |b: u8| match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        _ => None,
    };
    let (pairs, []) = text.as_bytes().as_chunks::<2>() else {
        return None;
    };
    let bytes = pairs
        .iter()
        .map(|[high, low]| Some(digit(*high)? << 4 | digit(*low)?));
    bytes.collect()
}

pub fn hex(bytes: &[u8]) -> String {
    let mut text = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        write!(text, "{byte:02x}").expect("writing to a string cannot fail");
    }
    text
}

/// Passes at the earlier of two clocks. The steady one cannot be set back but stops while the
/// computer sleeps. The other one keeps going.
#[derive(Clone, Copy, Debug)]
pub struct Deadline(Instant, SystemTime);

impl Deadline {
    pub fn after(time: Duration) -> Self {
        Self(Instant::now() + time, SystemTime::now() + time)
    }

    pub fn passed(&self) -> bool {
        Instant::now() >= self.0 || SystemTime::now() >= self.1
    }

    /// As after a sleep that was long enough: only the clock that keeps going has reached it.
    #[cfg(test)]
    pub fn slept_through() -> Self {
        Self(
            Instant::now() + Duration::from_secs(3600),
            SystemTime::now(),
        )
    }
}
