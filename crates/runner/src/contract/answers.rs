use std::mem::discriminant;

use serde::{Deserialize, Deserializer, Serialize};

use super::{
    requests::{Pays, Reach},
    words::{
        Argument, Count, Few, Format1, FullPath, Id, ModelName, Name, Server, Set, Why, Words,
    },
};
use crate::adapter::{Effort, LineKind};

/// All of it is a report, and all text in it is untrusted.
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
    Room(Planned),
    Models(Listed),
}

impl Answer {
    /// It says that nothing was made ready or started.
    pub(super) fn is_refused(&self) -> bool {
        matches!(
            self,
            Self::Prepare(Prepared::Refused { .. })
                | Self::Go(Started::Refused { .. })
                | Self::Room(Planned::Refused { .. })
        )
    }
}

impl End {
    /// The end, or the reason for it, is not known.
    pub(super) fn is_vague(&self) -> bool {
        matches!(self, Self::Unknown | Self::Failed(Failed::Unknown { .. }))
    }

    /// Whether both can be the same end. What is unknown can become known.
    pub(super) fn fits(&self, other: &Self) -> bool {
        match (self, other) {
            (Self::Unknown, _) | (_, Self::Unknown) => true,
            (Self::Failed(one), Self::Failed(two)) => {
                self.is_vague() || other.is_vague() || discriminant(one) == discriminant(two)
            }
            _ => discriminant(self) == discriminant(other),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Description {
    pub format: Format1,
    pub name: Id,
    pub version: Id,
    pub accounts: Few<Account, 0, 50>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Account {
    /// Stands for who is signed in, who pays and where the data goes. Another one of these is
    /// another account.
    pub id: Id,
    pub name: Id,
    pub version: Option<Id>,
    pub pays: Pays,
    pub reach: Reach,
    /// For the owner, before the first start.
    pub about: Why,
    pub ready: Ready,
    pub can: Can,
    /// The optional calls that it takes, also those that Orchard does not know.
    pub calls: Set<Name, 0, 50>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "is", rename_all = "snake_case")]
pub enum Ready {
    Yes,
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
#[serde(rename_all = "camelCase")]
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
    /// Its product may go on with a run that is not over. The owner sees this before the first run.
    pub goes_on: Ability,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "is", rename_all = "snake_case")]
pub enum Prepared {
    Prepared,
    Refused { why: Why },
    Unknown { why: Why },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "is", rename_all = "snake_case")]
pub enum Started {
    Started,
    Refused { why: Why },
    Unknown { why: Why },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "is", rename_all = "snake_case")]
pub enum Looked {
    Seen(Box<Seen>),
    /// The runner has no picture now. This says nothing about the agent.
    Unseen {
        why: Why,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Seen {
    /// The product's own name for the conversation.
    pub thread: Option<Id>,
    pub state: State,
    pub facts: Facts,
    pub lines: Few<Line, 0, 200>,
    pub missing: Missing,
    /// The place after the last of these lines.
    pub next: Id,
    /// No line will follow.
    pub last: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "is", rename_all = "snake_case")]
pub enum State {
    Prepared,
    Working {
        turn: Option<Id>,
    },
    /// It goes on only after a person or a Lead did something.
    Waiting {
        turn: Option<Id>,
        on: Few<Wish, 1, 50>,
    },
    /// This turn ended. Something of it can still run.
    Over {
        turn: Option<Id>,
        end: End,
    },
}

impl State {
    pub fn is_at_work(&self) -> bool {
        matches!(self, Self::Working { .. } | Self::Waiting { .. })
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "for", rename_all = "snake_case")]
pub enum Wish {
    /// Only the owner decides it. A runner that cannot tell the two apart says this.
    Permission {
        id: Id,
        text: Words,
    },
    Question(Question),
}

/// Asked by the product itself. A Lead may answer it. Without options it has to be `free`. `Talk`
/// sees to that, because what the built-in runner says is never read from a line.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Question {
    pub id: Id,
    pub text: Words,
    pub options: Set<Words, 0, 20>,
    /// It also takes own words.
    pub free: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "is", rename_all = "snake_case")]
pub enum End {
    /// The agent stopped talking. It never means that the work is done.
    Completed,
    Interrupted,
    Unknown,
    Failed(Failed),
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "because", rename_all = "snake_case")]
pub enum Failed {
    UsageLimit { detail: Why, resets: Option<Resets> },
    SignedOut { detail: Why },
    PermissionDenied { detail: Why },
    Refusal { detail: Why },
    Connection { detail: Why },
    Unknown { detail: Why },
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
pub struct Facts {
    /// The one that answered, not the one that was asked for. The same holds for `effort`.
    pub model: Option<Id>,
    /// The one that was asked for. A runner that cannot always name `model` says at least this.
    /// `None` if the key is not there, and `Some(None)` if it is `null`.
    #[serde(
        default,
        deserialize_with = "also_null",
        skip_serializing_if = "Option::is_none"
    )]
    pub asked: Option<Option<Id>>,
    pub effort: Option<Id>,
    pub tokens: Option<Count>,
    pub context: Option<Context>,
    pub agents: Option<Count>,
    pub commands: Option<Count>,
    /// Whether a person wrote to this agent in the runner's own product. False is a claim too.
    #[serde(
        default,
        deserialize_with = "also_null",
        skip_serializing_if = "Option::is_none"
    )]
    pub steered: Option<Option<bool>>,
}

/// For a key that a runner may leave out or set to `null`. A line is compared with what was read from
/// it, so the two have to stay apart.
fn also_null<'de, D: Deserializer<'de>, T: Deserialize<'de>>(
    from: D,
) -> Result<Option<Option<T>>, D::Error> {
    Option::deserialize(from).map(Some)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Context {
    pub used: Count,
    pub size: Count,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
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

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "left", rename_all = "snake_case")]
pub enum Left {
    /// Nothing is running, waiting or on its way, and nothing can ever start again.
    Nothing,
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

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "is", rename_all = "snake_case")]
pub enum Settled {
    Taken,
    /// That is over or was another one, and nothing happened.
    Outdated,
    Unknown {
        why: Why,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "is", rename_all = "snake_case")]
pub enum Planned {
    Room(Box<RoomPlan>),
    Refused { why: Why },
}

/// Besides the system's programs, the run's own folders and Orchard's tools. The owner confirms
/// exactly this. See [`RoomPlan::check`] for what is refused.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RoomPlan {
    /// All of the room ends with it.
    pub program: FullPath,
    pub args: Few<Argument, 0, 20>,
    pub readable: Set<FullPath, 0, 20>,
    /// Nothing else can be reached.
    pub servers: Set<Server, 0, 20>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "is", rename_all = "snake_case")]
pub enum Listed {
    Models(ModelList),
    Unknown { why: Why },
}

/// A help for the owner and never a limit. They can ask for a model that is not in it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ModelList {
    /// In the product's own order. No name is there twice.
    pub models: Few<ListedModel, 1, 100>,
    /// The runner is sure that there are no others.
    pub all: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ListedModel {
    pub name: ModelName,
    /// What people call it.
    pub title: Option<Id>,
    /// Those that [`Prepare`](super::Prepare) can ask of it. Empty if there is no choice.
    pub efforts: Option<Set<Effort, 0, 3>>,
}
