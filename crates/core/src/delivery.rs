//! What Orchard tells a phase in its own words. News of artifacts is in [`crate::artifact`].

pub const CHECK_CHANGED: &str = "check_changed";

/// The owner answered a question.
pub const DECISION: &str = "decision";
/// The project's Lead settled a routine question. Never a decision.
pub const INTERPRETATION: &str = "interpretation";
/// The owner wrote to this phase, or sent its result back.
pub const NOTE: &str = "note";
/// The owner approved another revision of the design.
pub const DESIGN: &str = "design";
/// A worker asks its project's Lead.
pub const QUESTION: &str = "question";
/// A result that the owner lets the project's Lead decide.
pub const RESULT: &str = "result";
/// Something changed at an artifact that is linked to the task.
pub const NEWS: &str = "artifact_news";

/// One message on its way to one phase.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Delivery {
    pub id: i64,
    /// What it is about: the question that it answers, a result or an artifact.
    pub about: String,
    pub kind: String,
    pub revision: String,
    pub key: String,
    pub value: String,
    pub author: String,
    /// For an answer to a question.
    pub chosen: Option<Chosen>,
}

/// Which option an answer chose. Two options can have the same label.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Chosen {
    /// Which wording of the question was answered, from 1.
    pub wording: i64,
    /// The option's ID and consequence, or neither for none of these.
    pub response: Option<String>,
    pub consequence: Option<String>,
}
