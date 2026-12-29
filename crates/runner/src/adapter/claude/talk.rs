//! Claude Code with its input left open, so that it hears the owner while it works. Everything else is as
//! in a run that hears nothing: the same command line, settings and sandbox. See decision 008.

use serde_json::{Value, json};

use super::{
    Answered, ClaudeReader, Ending, Exit, LineKind, LogLine, Reader, Stream, at, is_an_id,
};
use crate::adapter::{Became, OwnerWords, Steered};

/// Beside what every run gets.
pub(super) const HEARS: [&str; 3] = [
    "--input-format",
    "stream-json",
    // It says each message again that it took from its input.
    "--replay-user-messages",
];

pub(super) struct TalkReader {
    reader: ClaudeReader,
    says: Vec<u8>,
    /// Went out, and Claude Code named none of them yet.
    open: Vec<String>,
    steered: Vec<Steered>,
    /// It gave its result. From then on nothing more goes in, so that it ends.
    is_over: bool,
}

impl TalkReader {
    pub fn new(task: &str) -> Self {
        let mut all = Self {
            reader: ClaudeReader::default(),
            says: Vec::new(),
            open: Vec::new(),
            steered: Vec::new(),
            is_over: false,
        };
        all.say(task, None);
        all
    }

    fn say(&mut self, text: &str, id: Option<&str>) {
        let mut line = json!({
            "type": "user",
            "message": { "role": "user", "content": text },
            "parent_tool_use_id": null,
        });
        if let Some(id) = id {
            line["uuid"] = id.into();
        }
        // For Node a line also ends at these two, and JSON lets them stand as they are.
        let line = line.to_string();
        let line = line
            .replace('\u{2028}', "\\u2028")
            .replace('\u{2029}', "\\u2029");
        self.says.extend_from_slice(line.as_bytes());
        self.says.push(b'\n');
    }

    fn got(&mut self, id: &str) {
        let before = self.open.len();
        self.open.retain(|one| one != id);
        if self.open.len() < before {
            let (id, became) = (id.into(), Became::Got);
            self.steered.push(Steered { id, became });
        }
    }

    fn refuse(&mut self, id: String, why: &str) {
        let became = Became::Refused(why.into());
        self.steered.push(Steered { id, became });
    }
}

impl Reader for TalkReader {
    fn line(&mut self, stream: Stream, line: &[u8]) -> Vec<LogLine> {
        let event = match stream {
            Stream::Out => serde_json::from_slice::<Value>(line).unwrap_or_default(),
            Stream::Err => Value::Null,
        };
        match at(&event, "/type") {
            // What went in comes out again. It is no work of the agent's.
            "user" if event["isReplay"] == true => {
                self.reader.may_have_asked = true;
                self.got(at(&event, "/uuid"));
                return Vec::new();
            }
            "result" => {
                self.is_over = true;
                let named = event["user_message_uuids"].as_array();
                for id in named.into_iter().flatten().filter_map(Value::as_str) {
                    self.got(id);
                }
            }
            // Words that came right before the result begin another turn, and the run ends as that one does.
            "assistant" | "stream_event" if self.is_over => self.reader.ending = None,
            _ => {}
        }
        self.reader.line(stream, line)
    }

    fn answered(&mut self) -> Option<Answered> {
        self.reader.answered()
    }

    fn asks_for(&mut self) -> Option<String> {
        self.reader.asks_for()
    }

    fn steer(&mut self, words: OwnerWords) {
        if self.is_over {
            return self.refuse(words.id, "The agent had just finished");
        }
        // Claude Code takes nothing else, and would end at such a line.
        if !is_an_id(&words.id) {
            return self.refuse(words.id, "Claude Code would not take this message");
        }
        self.say(&words.text, Some(&words.id));
        self.open.push(words.id);
    }

    fn says(&mut self) -> Vec<u8> {
        std::mem::take(&mut self.says)
    }

    fn has_said_all(&self) -> bool {
        self.is_over
    }

    fn steered(&mut self) -> Vec<Steered> {
        std::mem::take(&mut self.steered)
    }

    fn shortened(&mut self) -> bool {
        self.reader.shortened()
    }

    fn did_nothing(&self) -> bool {
        self.reader.did_nothing()
    }

    fn limit(&self) -> Option<Ending> {
        self.reader.limit()
    }

    fn end(&mut self, exit: Exit) -> Ending {
        self.reader.end(exit)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const ID: &str = "0199a1b2-0000-4000-8000-000000000001";

    fn words(id: &str) -> OwnerWords {
        OwnerWords {
            id: id.into(),
            text: "Look at the flag".into(),
        }
    }

    fn hears(reader: &mut TalkReader, said: &Value) {
        reader.line(Stream::Out, said.to_string().as_bytes());
    }

    #[test]
    fn every_message_is_one_line_whatever_is_in_it() {
        let task = "One\nTwo\r\u{2028}three\u{2029} \"four\"";
        let mut reader = TalkReader::new(task);
        let said = String::from_utf8(reader.says()).unwrap();
        assert!(!said.contains(['\r', '\u{2028}', '\u{2029}']));
        assert_eq!(said.matches('\n').count(), 1);
        let said: Value = serde_json::from_str(&said).unwrap();
        assert_eq!(at(&said, "/message/content"), task);
    }

    #[test]
    fn nothing_goes_in_after_the_result() {
        let mut reader = TalkReader::new("The task");
        reader.says();
        hears(
            &mut reader,
            &json!({ "type": "user", "uuid": ID, "isReplay": true }),
        );
        assert_eq!(reader.steered(), [], "Nobody sent it");
        assert!(!reader.has_said_all());
        let result = json!({ "type": "result", "subtype": "success", "is_error": false });
        hears(&mut reader, &result);
        assert!(reader.has_said_all());
        reader.steer(words(ID));
        assert_eq!(reader.says(), b"");
        let became = Became::Refused("The agent had just finished".into());
        let id = ID.into();
        assert_eq!(reader.steered(), [Steered { id, became }]);
    }

    #[test]
    fn a_message_that_claude_code_could_not_name_again_never_goes_out() {
        let mut reader = TalkReader::new("The task");
        reader.says();
        reader.steer(words("message 1"));
        assert_eq!(reader.says(), b"");
        assert!(matches!(
            &reader.steered()[..],
            [Steered {
                became: Became::Refused(_),
                ..
            }]
        ));
    }

    /// Else a run that never reached a model could count as one that did, or the other way around.
    #[test]
    fn only_a_run_that_took_its_task_did_something() {
        let mut reader = TalkReader::new("The task");
        assert!(reader.did_nothing());
        hears(
            &mut reader,
            &json!({ "type": "user", "uuid": ID, "isReplay": true }),
        );
        assert!(!reader.did_nothing());
    }
}
