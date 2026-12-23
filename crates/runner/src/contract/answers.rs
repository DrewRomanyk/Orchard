use serde::{Deserialize, Serialize};

use super::{
    requests::{Pays, Reach},
    words::{Count, Few, Format1, Id, Name, Why, Words, known, unlike},
};
use crate::adapter::LineKind;

/// What a runner says. All of it is a report, and all text in it is untrusted.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "call", rename_all = "snake_case")]
pub enum Answer {
    Describe(Description),
    Prepare(Prepared),
    Go(Started),
    Look(Looked),
    Stop(Left),
    Hint(Settled),
    Decide(Settled),
    Answer(Settled),
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Description {
    pub format: Format1,
    pub name: Id,
    pub version: Id,
    pub accounts: Few<Account, 0, 50>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Account {
    /// Stands for who is signed in, who pays and where the data goes. Another one of these is
    /// another account.
    pub id: Id,
    pub name: Id,
    #[serde(deserialize_with = "known")]
    pub version: Option<Id>,
    pub pays: Pays,
    pub reach: Reach,
    /// For the owner, before the first start.
    pub about: Why,
    pub ready: Ready,
    pub can: Can,
    /// The optional calls that it takes, also those that Orchard does not know.
    #[serde(deserialize_with = "unlike")]
    pub calls: Few<Name, 0, 50>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "is", rename_all = "snake_case", deny_unknown_fields)]
pub enum Ready {
    Yes {},
    No { why: Why },
    Unknown { why: Why },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Ability {
    Yes,
    No,
    Unknown,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Can {
    /// Give Orchard's tools to this run's agent and to nobody else. Without it nothing starts.
    pub own_tools: Ability,
    pub clean_setup: Ability,
    pub owner_setup: Ability,
    pub sandbox: Ability,
    pub model: Ability,
    pub effort: Ability,
    pub sees_sent: Ability,
    pub confirm_stop: Ability,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "is", rename_all = "snake_case", deny_unknown_fields)]
pub enum Prepared {
    Prepared {},
    Refused { why: Why },
    Unknown { why: Why },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "is", rename_all = "snake_case", deny_unknown_fields)]
pub enum Started {
    Started {},
    Refused { why: Why },
    Unknown { why: Why },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "is", rename_all = "snake_case", deny_unknown_fields)]
pub enum Looked {
    Seen(Box<Seen>),
    /// The runner has no picture now. This says nothing about the agent.
    Unseen {
        why: Why,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Seen {
    /// The product's own name for the conversation.
    #[serde(deserialize_with = "known")]
    pub thread: Option<Id>,
    pub state: State,
    pub facts: Facts,
    /// What came after the place that was asked for.
    pub lines: Few<Line, 0, 200>,
    pub missing: Missing,
    /// The place after the last of these lines.
    pub next: Id,
    /// No line will follow.
    pub last: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "is", rename_all = "snake_case", deny_unknown_fields)]
pub enum State {
    Prepared {},
    Working {
        #[serde(deserialize_with = "known")]
        turn: Option<Id>,
    },
    /// It goes on only after a person or a Lead did something.
    Waiting {
        #[serde(deserialize_with = "known")]
        turn: Option<Id>,
        on: Few<Wish, 1, 50>,
    },
    /// This turn ended. Something of it can still run.
    Over {
        #[serde(deserialize_with = "known")]
        turn: Option<Id>,
        end: End,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "for", rename_all = "snake_case", deny_unknown_fields)]
pub enum Wish {
    /// Only the owner decides it. A runner that cannot tell the two apart says this.
    Permission {
        id: Id,
        text: Words,
    },
    Question(Question),
}

/// Asked by the product itself. A Lead may answer it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(try_from = "Asked")]
pub struct Question {
    pub id: Id,
    pub text: Words,
    pub options: Few<Words, 0, 20>,
    /// It also takes own words.
    pub free: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Asked {
    id: Id,
    text: Words,
    #[serde(deserialize_with = "unlike")]
    options: Few<Words, 0, 20>,
    free: bool,
}

impl TryFrom<Asked> for Question {
    type Error = &'static str;

    fn try_from(asked: Asked) -> Result<Self, Self::Error> {
        let Asked {
            id,
            text,
            options,
            free,
        } = asked;
        if options.is_empty() && !free {
            return Err("Nobody could answer this question");
        }
        Ok(Self {
            id,
            text,
            options,
            free,
        })
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "is", rename_all = "snake_case", deny_unknown_fields)]
pub enum End {
    /// The agent stopped talking. It never means that the work is done.
    Completed {},
    Interrupted {},
    Unknown {},
    Failed(Failed),
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "because", rename_all = "snake_case", deny_unknown_fields)]
pub enum Failed {
    UsageLimit {
        detail: Why,
        #[serde(deserialize_with = "known")]
        resets: Option<Resets>,
    },
    SignedOut {
        detail: Why,
    },
    PermissionDenied {
        detail: Why,
    },
    Refusal {
        detail: Why,
    },
    Connection {
        detail: Why,
    },
    Unknown {
        detail: Why,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum Resets {
    /// Seconds since 1970, UTC.
    At(Count),
    /// The tool's own words.
    Said(Why),
}

/// What the runner knows now. None is unknown, and zero is a claim.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Facts {
    /// The one that answered, not the one that was asked for. The same holds for `effort`.
    #[serde(deserialize_with = "known")]
    pub model: Option<Id>,
    #[serde(deserialize_with = "known")]
    pub effort: Option<Id>,
    #[serde(deserialize_with = "known")]
    pub tokens: Option<Count>,
    #[serde(deserialize_with = "known")]
    pub context: Option<Context>,
    #[serde(deserialize_with = "known")]
    pub agents: Option<Count>,
    #[serde(deserialize_with = "known")]
    pub commands: Option<Count>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Context {
    pub used: Count,
    pub size: Count,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Line {
    pub kind: LineKind,
    pub text: Words,
    /// It says what a tool sent out of this computer. The runner keeps it until it is confirmed.
    pub sent: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Missing {
    Nothing,
    /// Some are gone before the first of these lines.
    Lines,
    /// Also one about something that was sent. That stays for the rest of the run.
    Sent,
}

/// What is left after a stop.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "left", rename_all = "snake_case", deny_unknown_fields)]
pub enum Left {
    /// Nothing is running, waiting or on its way, and nothing can ever start again.
    Nothing {},
    Something {
        why: Why,
    },
    Unknown {
        because: Because,
        why: Why,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Because {
    /// All that was ever seen has ended and nothing can start again, but something could have got
    /// away unseen. Never while anything is known to live.
    Detached,
    /// A start may still be on its way.
    Late,
    Unreachable,
    Other,
}

/// What became of a hint, a decision or an answer.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "is", rename_all = "snake_case", deny_unknown_fields)]
pub enum Settled {
    Taken {},
    /// That is over or was another one, and nothing happened.
    Outdated {},
    Unknown {
        why: Why,
    },
}
