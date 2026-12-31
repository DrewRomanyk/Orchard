use std::{collections::BTreeSet, ops::Deref};

use serde::{Deserialize, Serialize};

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

#[cfg(test)]
mod tests {
    use super::{Argument, Few, FullPath, Set};

    #[test]
    fn each_limit_holds_on_both_sides() {
        let tree = |count| Argument::try_from("🌳".repeat(count)).is_ok();
        assert!(tree(0) && tree(4000) && !tree(4001));
        let path = |count| FullPath::try_from(format!("/{}", "a".repeat(count))).is_ok();
        assert!(path(3999) && !path(4000));
        assert!(FullPath::try_from("/a/..b/.c".to_owned()).is_ok());
        for bad in [
            "", "/", "a", "/a/", "//a", "/a/../b", "/a/./b", "/a/..", "/a\nb",
        ] {
            assert!(FullPath::try_from(bad.to_owned()).is_err(), "{bad:?}");
        }
        let few = |count| Few::<_, 1, 3>::try_from(vec![0; count]).is_ok();
        assert_eq!([0, 1, 3, 4].map(few), [false, true, true, false]);
    }

    #[test]
    fn nothing_is_twice_in_a_set() {
        assert!(Set::<_, 0, 3>::try_from(vec![1, 2, 3]).is_ok());
        assert!(Set::<_, 0, 3>::try_from(vec![1, 2, 1]).is_err());
        assert!(Set::<_, 0, 3>::try_from(vec![1, 2, 3, 4]).is_err());
    }
}
