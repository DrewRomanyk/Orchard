use std::{collections::BTreeSet, ops::Deref, path::Path};

use serde::{Deserialize, Serialize};

use crate::adapter::is_a_model;

macro_rules! word {
    ($(#[$about:meta])* $name:ident, $fits:expr) => {
        $(#[$about])*
        #[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
        #[serde(try_from = "String", into = "String")]
        pub struct $name(String);

        impl TryFrom<String> for $name {
            type Error = String;

            fn try_from(text: String) -> Result<Self, String> {
                let fits: fn(&str) -> bool = $fits;
                if fits(&text) {
                    Ok(Self(text))
                } else {
                    Err(format!("{:?} does not fit as {}", start(&text), stringify!($name)))
                }
            }
        }

        impl From<$name> for String {
            fn from(word: $name) -> Self {
                word.0
            }
        }

        impl Deref for $name {
            type Target = str;

            fn deref(&self) -> &str {
                &self.0
            }
        }
    };
}

fn start(text: &str) -> String {
    text.chars().take(40).collect()
}

fn at_most(text: &str, most: usize) -> bool {
    text.chars().nth(most).is_none()
}

fn control(c: char) -> bool {
    c < ' '
}

/// The schemas name the same ones, because languages differ about them.
fn blank(c: char) -> bool {
    c <= ' ' || c == '\u{feff}' || c.is_whitespace()
}

fn says_something(text: &str, most: usize) -> bool {
    at_most(text, most) && !text.chars().all(blank)
}

word!(
    /// One line without spaces around it.
    Id,
    |text| says_something(text, 200) && !text.starts_with(blank) && !text.ends_with(blank) && !text.contains(control)
);

word!(
    /// Orchard makes it up for one worker. No other run anywhere ever gets the same one.
    RunId,
    |text| (16..=100).contains(&text.len())
        && text.bytes().all(|b| matches!(b, b'a'..=b'z' | b'0'..=b'9' | b'-'))
);

word!(
    /// The name of a tool or of an optional call. An unknown one is no error.
    Name,
    |text| (1..=64).contains(&text.len())
        && text.bytes().all(|b| matches!(b, b'a'..=b'z' | b'_'))
);

word!(
    /// The name of a variable for the agent's commands. Never `PATH`, which has a place of its own.
    Variable,
    |text| (1..=64).contains(&text.len())
        && text != "PATH"
        && text.starts_with(|c: char| c.is_ascii_uppercase())
        && text.bytes().all(|b| matches!(b, b'A'..=b'Z' | b'0'..=b'9' | b'_'))
);

word!(
    /// Absolute, and written in one way only, so that two paths can be compared as words. It says
    /// nothing about links on the disk.
    FullPath,
    |text| {
        let mut parts = text.split('/');
        at_most(text, 4000)
            && !text.contains(control)
            && parts.next() == Some("")
            && text.len() > 1
            && parts.all(|part| !matches!(part, "" | "." | ".."))
    }
);

word!(
    /// What a run asks for. It becomes an argument of a program.
    ModelName,
    is_a_model
);

word!(
    /// Why something is so, for the owner.
    Why,
    |text| says_something(text, 1000)
);

word!(
    /// What exactly an agent wants to do or know, an answer to it, or a line of the log.
    Words,
    |text| says_something(text, 4000)
);

word!(
    /// The first message of a run.
    Message,
    |text| says_something(text, 20_000)
);

word!(
    /// One argument of a program. It may be empty.
    Argument,
    |text| at_most(text, 4000)
);

word!(
    /// The name of a server and its port, such as `example.com:443`. Never several.
    Server,
    |text| text.len() <= 260
        && text.rsplit_once(':').is_some_and(|(name, port)| {
            let end = |c: Option<char>| c.is_some_and(|c| c.is_ascii_alphanumeric());
            let number = port.parse::<u16>().is_ok_and(|number| number > 0);
            number
                && port.starts_with(|c: char| matches!(c, '1'..='9'))
                && end(name.chars().next())
                && end(name.chars().last())
                && name.bytes().all(|b| matches!(b, b'a'..=b'z' | b'0'..=b'9' | b'.' | b'-'))
        })
);

impl FullPath {
    /// The same folder, or something in it.
    pub fn within(&self, folder: &Self) -> bool {
        Path::new(&self.0).starts_with(&folder.0)
    }
}

/// A number that every language can count to.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(try_from = "u64", into = "u64")]
pub struct Count(u64);

impl TryFrom<u64> for Count {
    type Error = String;

    fn try_from(number: u64) -> Result<Self, String> {
        if number < 1 << 53 {
            Ok(Self(number))
        } else {
            Err(format!("{number} is too large"))
        }
    }
}

impl From<Count> for u64 {
    fn from(count: Count) -> Self {
        count.0
    }
}

/// How many milliseconds a look may wait for news.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(try_from = "u16", into = "u16")]
pub struct Wait(u16);

impl TryFrom<u16> for Wait {
    type Error = String;

    fn try_from(milliseconds: u16) -> Result<Self, String> {
        if milliseconds <= 1000 {
            Ok(Self(milliseconds))
        } else {
            Err("A longer wait would hold up a stop".into())
        }
    }
}

impl From<Wait> for u16 {
    fn from(wait: Wait) -> Self {
        wait.0
    }
}

/// The only format there is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(try_from = "u64", into = "u64")]
pub struct Format1;

impl TryFrom<u64> for Format1 {
    type Error = String;

    fn try_from(format: u64) -> Result<Self, String> {
        if format == 1 {
            Ok(Self)
        } else {
            Err(format!("Format {format} is not known here"))
        }
    }
}

impl From<Format1> for u64 {
    fn from(_: Format1) -> Self {
        1
    }
}

/// From `LEAST` to `MOST` of something.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(try_from = "Vec<T>")]
#[serde(bound(deserialize = "T: Deserialize<'de>"))]
pub struct Few<T, const LEAST: usize, const MOST: usize>(Vec<T>);

impl<T, const LEAST: usize, const MOST: usize> TryFrom<Vec<T>> for Few<T, LEAST, MOST> {
    type Error = String;

    fn try_from(all: Vec<T>) -> Result<Self, String> {
        if (LEAST..=MOST).contains(&all.len()) {
            Ok(Self(all))
        } else {
            Err(format!("{} is not from {LEAST} to {MOST}", all.len()))
        }
    }
}

impl<T, const LEAST: usize, const MOST: usize> Deref for Few<T, LEAST, MOST> {
    type Target = [T];

    fn deref(&self) -> &[T] {
        &self.0
    }
}

/// The same, and nothing is in it twice.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(try_from = "Vec<T>")]
#[serde(bound(deserialize = "T: Deserialize<'de> + Ord"))]
pub struct Set<T, const LEAST: usize, const MOST: usize>(Few<T, LEAST, MOST>);

impl<T: Ord, const LEAST: usize, const MOST: usize> TryFrom<Vec<T>> for Set<T, LEAST, MOST> {
    type Error = String;

    fn try_from(all: Vec<T>) -> Result<Self, String> {
        let few = Few::try_from(all)?;
        if few.iter().collect::<BTreeSet<_>>().len() < few.len() {
            return Err("Something is in the list twice".into());
        }
        Ok(Self(few))
    }
}

impl<T, const LEAST: usize, const MOST: usize> Deref for Set<T, LEAST, MOST> {
    type Target = [T];

    fn deref(&self) -> &[T] {
        &self.0
    }
}
