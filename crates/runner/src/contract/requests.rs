use serde::{Deserialize, Serialize};

use super::words::{Argument, Few, FullPath, Id, Message, Name, RunId, Set, Variable, Wait, Words};
use crate::adapter::Effort;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "call", rename_all = "snake_case")]
pub enum Request {
    Describe,
    Prepare(Box<Prepare>),
    Go(Run),
    Look(Look),
    Stop(Run),
    Hint(Hint),
    Decide(Decide),
    Answer(Reply),
    Room(RoomFor),
    Models(ModelsOf),
}

impl Request {
    /// The run that it is about, and the folder for the runner's notes about it.
    pub fn run(&self) -> Option<(&RunId, &FullPath)> {
        Some(match self {
            Self::Describe | Self::Room(_) | Self::Models(_) => return None,
            Self::Prepare(ask) => (&ask.run, &ask.files),
            Self::Go(ask) | Self::Stop(ask) => (&ask.run, &ask.files),
            Self::Look(ask) => (&ask.run, &ask.files),
            Self::Hint(ask) => (&ask.run, &ask.files),
            Self::Decide(ask) => (&ask.run, &ask.files),
            Self::Answer(ask) => (&ask.run, &ask.files),
        })
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Run {
    pub run: RunId,
    pub files: FullPath,
}

/// Every field is a demand.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Prepare {
    pub run: RunId,
    pub files: FullPath,
    pub title: Id,
    /// Stands for who is signed in, who pays and where the data goes, as the owner confirmed it.
    pub account: Id,
    pub pays: Pays,
    pub reach: Reach,
    pub setup: Setup,
    pub sandbox: bool,
    /// The tool's own default if there is none. So is `effort`.
    pub model: Option<Id>,
    pub effort: Option<Effort>,
    pub place: Place,
    pub message: Message,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Pays {
    ClaudePlan,
    ChatgptPlan,
    GooglePlan,
    ApiKey,
    Nobody,
    Unknown,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Reach {
    /// Everything it does outside its folder goes through Orchard's tools.
    OrchardOnly,
    /// It could use the owner's own logins.
    OwnLogins,
    Unknown,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Setup {
    /// Without what could act on its own: the owner's MCP servers, plugins, hooks and rules.
    Clean,
    Owner,
}

/// Where the agent works. A new kind goes only to a runner that said it takes it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "is", rename_all = "snake_case")]
pub enum Place {
    Local(Local),
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Local {
    pub folder: FullPath,
    pub scratch: FullPath,
    pub readable: Few<FullPath, 0, 100>,
    /// Orchard's own folder. No command of the agent may read it.
    pub private: FullPath,
    pub tools: Tools,
    /// Only for a runner whose room says that it takes them.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub programs: Option<Programs>,
}

/// What the project pins. The project chooses it, so it is for the agent's commands alone, and for
/// nothing that starts the product or builds a sandbox.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Programs {
    pub readable: Few<FullPath, 1, 100>,
    /// They come first in `PATH`.
    pub path: Few<FullPath, 1, 100>,
    /// No name is there twice.
    pub variables: Few<Setting, 0, 20>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Setting {
    pub name: Variable,
    pub value: Argument,
}

/// The MCP server with Orchard's tools, for this run's agent and nobody else.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Tools {
    pub program: FullPath,
    /// One is the path of the file with the token. The runner never opens it.
    pub args: Few<Argument, 1, 20>,
    pub names: Set<Name, 1, { usize::MAX }>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Look {
    pub run: RunId,
    pub files: FullPath,
    /// The last `next` whose lines are stored. The runner may forget what came before it.
    pub after: Option<Id>,
    pub wait: Wait,
}

/// A message waits in Orchard. It has no words of its own, so nothing can take it for an answer.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Hint {
    pub run: RunId,
    pub files: FullPath,
    pub turn: Id,
}

/// The owner's decision about exactly what was shown.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Decide {
    pub run: RunId,
    pub files: FullPath,
    pub permission: Id,
    pub turn: Option<Id>,
    pub text: Words,
    pub allow: bool,
}

/// The answer of the Lead or the owner to exactly what the product asked.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Reply {
    pub run: RunId,
    pub files: FullPath,
    pub question: Id,
    pub turn: Option<Id>,
    pub text: Words,
    pub answer: Words,
}

/// About no run, so that the owner can see the room before the first one.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RoomFor {
    pub account: Id,
}

/// About no run either. Asked when the owner opens the choice.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ModelsOf {
    pub account: Id,
}
