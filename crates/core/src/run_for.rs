//! What a run is for. That there is no task does not say that it is a Lead, so whoever means the
//! Lead has to say so.

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum RunFor {
    /// One phase of a task.
    Task { project: String, task: String },
    /// A project's Lead.
    Lead { project: String },
    /// A thread, which belongs to no project. See decision 017.
    Thread,
}

impl RunFor {
    pub fn project(&self) -> Option<&str> {
        match self {
            Self::Task { project, .. } | Self::Lead { project } => Some(project),
            Self::Thread => None,
        }
    }

    pub fn task(&self) -> Option<&str> {
        match self {
            Self::Task { task, .. } => Some(task),
            Self::Lead { .. } | Self::Thread => None,
        }
    }
}
