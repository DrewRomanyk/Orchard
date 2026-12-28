use std::{fmt, io};

pub type Result<T> = std::result::Result<T, Error>;

#[derive(Debug)]
pub enum Error {
    /// A rule said no and nothing changed. The text is for the owner.
    Refused(String),
    /// A branch is not where the caller expected. It holds this commit now, or none.
    Moved(Option<String>),
    /// The disk is too full for it. The same can work once there is room, so nothing may be given up
    /// because of this. The text is for the owner.
    NoRoom(String),
    Failed(String),
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Refused(why) | Self::NoRoom(why) | Self::Failed(why) => f.write_str(why),
            Self::Moved(Some(at)) => write!(f, "The branch is at {at}, not where it was expected"),
            Self::Moved(None) => f.write_str("The branch does not exist"),
        }
    }
}

impl std::error::Error for Error {}

impl From<io::Error> for Error {
    fn from(error: io::Error) -> Self {
        match error.kind() {
            io::ErrorKind::StorageFull | io::ErrorKind::QuotaExceeded => {
                Self::NoRoom(error.to_string())
            }
            _ => Self::Failed(error.to_string()),
        }
    }
}

pub(crate) fn refused<T>(why: impl Into<String>) -> Result<T> {
    Err(Error::Refused(why.into()))
}

pub(crate) fn failed<T>(why: impl Into<String>) -> Result<T> {
    Err(Error::Failed(why.into()))
}
