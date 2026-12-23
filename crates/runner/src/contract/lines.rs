use serde::{Serialize, de::DeserializeOwned};
use serde_json::Value;

use super::{NoAnswer, answers::Answer, requests::Request};

/// How many bytes one line may have. Whoever reads from a program stops there, so this also
/// bounds every list before anyone counts it.
pub const LONGEST_LINE: usize = 16 * 1024 * 1024;

impl Request {
    pub fn read(line: &[u8]) -> Result<Self, NoAnswer> {
        read(line)
    }
}

impl Answer {
    pub fn read(line: &[u8]) -> Result<Self, NoAnswer> {
        read(line)
    }
}

/// The only way in for a line. Reading alone would pass over a missing `null`, a key that nobody
/// knows, or a list in place of an object. So the value has to be written again as it came.
fn read<T: DeserializeOwned + Serialize>(line: &[u8]) -> Result<T, NoAnswer> {
    let unreadable = |why: String| NoAnswer::Unreadable(why);
    if line.len() > LONGEST_LINE {
        return Err(unreadable("The line is too long".into()));
    }
    let came: Value =
        serde_json::from_slice(line).map_err(|error| unreadable(error.to_string()))?;
    // First, because a newer format can have anything else in it.
    if let Some(format) = came.get("format").filter(|format| **format != 1) {
        return Err(unreadable(format!(
            "It speaks format {format}, and Orchard only format 1"
        )));
    }
    // From the text, because a value has already lost a key that was there twice.
    let read: T = serde_json::from_slice(line).map_err(|error| unreadable(error.to_string()))?;
    if serde_json::to_value(&read).ok() != Some(came) {
        return Err(unreadable(
            "A key is missing, unknown or has another form".into(),
        ));
    }
    Ok(read)
}
