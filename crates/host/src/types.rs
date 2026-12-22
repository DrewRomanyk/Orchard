//! The contract with the client, as `web/src/api/types.ts` describes it. Explanations are there.

use serde::{Deserialize, Serialize};

pub type Id = String;

/// What the Host sends. Absent values are left out, because the contract has no `null`.
macro_rules! sent {
    ($($(#[$note:meta])* struct $name:ident {
        $($(#[$field_note:meta])* $field:ident: $type:ty,)*
        $(; $($maybe:ident: $maybe_type:ty,)*)?
    })*) => {$(
        $(#[$note])*
        #[derive(Clone, Debug, PartialEq, Eq, Serialize)]
        #[serde(rename_all = "camelCase")]
        pub struct $name {
            $($(#[$field_note])* pub $field: $type,)*
            $($(#[serde(skip_serializing_if = "Option::is_none")] pub $maybe: Option<$maybe_type>,)*)?
        }
    )*};
}

/// What a client sends. A field the contract does not have is refused.
macro_rules! received {
    ($($(#[$note:meta])* struct $name:ident { $($field:ident: $type:ty,)* })*) => {$(
        $(#[$note])*
        #[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
        #[serde(rename_all = "camelCase", deny_unknown_fields)]
        pub struct $name { $(pub $field: $type,)* }
    )*};
}

macro_rules! words {
    ($($(#[$note:meta])* enum $name:ident { $($word:ident,)* })*) => {$(
        $(#[$note])*
        #[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
        #[serde(rename_all = "snake_case")]
        pub enum $name { $($word,)* }

        impl $name {
            pub const ALL: &[Self] = &[$(Self::$word,)*];
        }
    )*};
}

words! {
    enum PhaseStatus { Blocked, Ready, Working, Asks, Stopped, Continue, Result, Done, }
    enum LeadStatus { Idle, Working, Stopped, }
    enum Ending { Finished, Asked, Stopped, Failed, Lost, }
    enum CheckState { Waiting, Running, Pass, Fail, Cancelled, Skipped, Unknown, }
    enum ResultVerdict { Accepted, SentBack, }
    enum MessageKind { Decision, Interpretation, Note, Check, Design, Question, }
    enum HelpKind { Clarification, Decision, Permission, Dependency, Environment, Failure, }
    enum HelpState { Open, Answered, Closed, }
    enum With { Lead, Owner, }
    enum AnswerKind { Decision, Interpretation, }
    enum Section { NeedsYou, Working, Waiting, Settled, }
    enum InboxKind {
        Question, Result, Stopped, Continue, ApproveDesign, Start, Working, Waiting, LeadAnswered,
        Done, Branch,
    }
    enum DeliveryState { Waiting, Delivered, Failed, }
    enum AccountKind { StandIn, Codex, Antigravity, Claude, }
    enum Budget { NotSet, NoLimit, Left, Spent, }
    /// The two amounts an owner can choose in the MVP.
    enum BudgetChoice { NotSet, NoLimit, }
    enum Starts { Ask, Balanced, }
    enum LogKind { Said, Ran, Edited, Orchard, Problem, }
    enum Problem { SignedOut, Forbidden, NotFound, Invalid, Outdated, Blocked, Failed, }
    enum Verdict { Accept, SendBack, }
}

sent! {
    struct Session { signed_in: bool, ; owner: String, csrf: String, demo: bool, }

    struct Project {
        id: Id,
        name: String,
        repo: String,
        git: String,
        base: String,
        checks: Vec<CheckCommand>,
        open_tasks: i64,
        ; lead: Lead,
    }

    /// Where a folder's branches really are.
    struct Repository { git: String, inside: bool, }

    struct Lead {
        account_id: Id,
        starts_itself: bool,
        status: LeadStatus,
        left: i64,
        needs_review: bool,
        waiting: Vec<Message>,
        ; run: Run, detail: String,
    }

    struct PhaseLine { id: Id, name: String, status: PhaseStatus, }

    struct TaskSummary {
        id: Id,
        project_id: Id,
        title: String,
        workflow: String,
        updated_at: String,
        phases: Vec<PhaseLine>,
    }

    struct Task {
        #[serde(flatten)]
        summary: TaskSummary,
        outcome: String,
        design: Design,
        phase_details: Vec<Phase>,
        requests: Vec<HelpRequest>,
    }

    struct Design {
        id: Id,
        title: String,
        revisions: Vec<RevisionLine>,
        latest: DesignRevision,
        ; publication: Publication, edit: DesignEdit,
    }

    struct RevisionLine { number: i64, author: String, at: String, }

    struct Publication { number: i64, revision: i64, by: String, at: String, }

    struct DesignRevision { number: i64, text: String, }

    struct DesignEdit {
        protected_sections: Vec<String>,
        other_sections: Vec<String>,
        closes: Vec<Id>,
    }

    struct Phase {
        id: Id,
        task_id: Id,
        name: String,
        purpose: String,
        proof: String,
        read_only: bool,
        status: PhaseStatus,
        base_moved: bool,
        needs_review: bool,
        history: Vec<Run>,
        checks: Vec<Check>,
        evidence: Vec<Evidence>,
        earlier: Vec<Id>,
        waiting: Vec<Message>,
        ;
        blocked_by: String,
        branch: String,
        base_commit: String,
        run: Run,
        save: Save,
        result: PhaseResult,
        delivery: Delivery,
        handoff_blocked: String,
    }

    struct Run {
        generation: i64,
        account_id: Id,
        started_at: String,
        publication: i64,
        revision: i64,
        ; ended_at: String, ending: Ending, detail: String, set_aside: SetAside,
        kept: String,
    }

    struct SetAside { #[serde(rename = "ref")] reference: String, files: i64, }

    struct Save { number: i64, commit: String, note: String, at: String, }

    struct Check {
        name: String,
        state: CheckState,
        commit: String,
        attempt: i64,
        ; output: String,
    }

    struct Evidence {
        claim: String,
        method: String,
        observed: String,
        commit: String,
        current: bool,
    }

    struct PhaseResult {
        id: Id,
        commit: String,
        publication: i64,
        revision: i64,
        summary: String,
        gaps: Vec<String>,
        at: String,
        ; decision: Decided,
    }

    struct Decided { kind: ResultVerdict, by: String, at: String, ; note: String, }

    struct Message { id: Id, kind: MessageKind, text: String, at: String, }

    struct HelpRequest {
        id: Id,
        task_id: Id,
        phase_id: Id,
        kind: HelpKind,
        state: HelpState,
        with: With,
        version: i64,
        wordings: i64,
        goal: String,
        situation: String,
        ask: String,
        blocking: bool,
        safe_default: String,
        attempts: Vec<String>,
        options: Vec<HelpOption>,
        publication: i64,
        revision: i64,
        account: String,
        asked_at: String,
        ;
        lead_note: String,
        owner_because: String,
        requested_scope: String,
        original: Original,
        recommendation: String,
        answer: Answered,
        corrected: Corrected,
        closed_because: String,
    }

    struct Original {
        goal: String,
        situation: String,
        ask: String,
        safe_default: String,
        attempts: Vec<String>,
        options: Vec<HelpOption>,
        ; recommendation: String,
    }

    struct HelpOption { response_id: Id, label: String, consequence: String, }

    struct Answered {
        kind: AnswerKind,
        label: String,
        wording: i64,
        by: String,
        at: String,
        ; response_id: Id, consequence: String, note: String, basis: String,
    }

    struct Corrected { label: String, at: String, ; note: String, }

    struct InboxItem {
        id: Id,
        section: Section,
        kind: InboxKind,
        title: String,
        detail: String,
        task_id: Id,
        project: String,
        at: String,
        ; phase_id: Id, request_id: Id,
    }

    struct Inbox { items: Vec<InboxItem>, }

    struct Account {
        id: Id,
        name: String,
        kind: AccountKind,
        available: bool,
        reach: String,
        pays: String,
        budget: Budget,
        starts: Starts,
        ; why: String,
    }

    struct Pack {
        name: String,
        version: String,
        description: String,
        skills: Vec<Skill>,
        workflows: Vec<Workflow>,
    }

    struct Skill { name: String, description: String, }

    struct Workflow {
        id: Id,
        name: String,
        version: String,
        description: String,
        fingerprint: String,
        design_template: String,
        phases: Vec<WorkflowPhase>,
    }

    struct WorkflowPhase {
        name: String,
        purpose: String,
        proof: String,
        read_only: bool,
        skills: Vec<String>,
    }

    struct Feedback {
        id: Id,
        expected: String,
        observed: String,
        impact: String,
        account: String,
        at: String,
        ;
        reproduction: String,
        hypothesis: String,
        task_id: Id,
        task_title: String,
        phase_id: Id,
        phase_name: String,
    }

    struct Delivery { state: DeliveryState, branch: String, ; why: String, other_name: String, }

    struct LogLine { n: i64, at: String, kind: LogKind, text: String, }

    struct Changes { of: String, from: String, to: String, files: Vec<FileChange>, more: i64, }

    struct FileChange { path: String, added: i64, removed: i64, ; patch: String, }

    struct Refusal { error: Problem, message: String, }

    struct Changed { tasks: Vec<Id>, projects: Vec<Id>, }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CheckCommand {
    pub name: String,
    pub command: Vec<String>,
}

/// Made by the client for one tap, or by the bridge for one tool call.
#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
#[serde(try_from = "String")]
pub struct RequestId(String);

impl RequestId {
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl TryFrom<String> for RequestId {
    type Error = &'static str;

    fn try_from(id: String) -> Result<Self, Self::Error> {
        let allowed = |b: u8| b.is_ascii_alphanumeric() || b"._-".contains(&b);
        if (1..=128).contains(&id.len()) && id.bytes().all(allowed) {
            Ok(Self(id))
        } else {
            Err("requestId must be 1 to 128 letters, digits, dots, hyphens or underscores")
        }
    }
}

received! {
    /// Not a tap, so it has no `requestId`.
    struct SignIn { code: String, }

    struct NewProject {
        request_id: RequestId,
        name: String,
        repo: String,
        git: String,
        base: String,
        checks: Vec<CheckCommand>,
    }

    struct SetLead {
        request_id: RequestId,
        account_id: Option<Id>,
        starts_itself: bool,
        was: Option<LeadShown>,
        working: Option<i64>,
    }

    struct LeadShown { account_id: Id, starts_itself: bool, }

    struct NewTask {
        request_id: RequestId,
        title: String,
        outcome: String,
        workflow: Id,
        fingerprint: String,
        design: String,
    }

    struct NewRevision { request_id: RequestId, text: String, after: i64, }

    struct Approval {
        request_id: RequestId,
        revision: i64,
        newest: i64,
        publication: i64,
        closes: Vec<SeenRequest>,
        stops: Vec<SeenWorker>,
        outdates: Vec<Id>,
    }

    struct SeenRequest { id: Id, version: i64, }

    struct SeenWorker { phase_id: Id, generation: i64, }

    struct SeenSave { phase_id: Id, number: i64, }

    struct Start {
        request_id: RequestId,
        account_id: Id,
        publication: i64,
        generation: i64,
        base_commit: String,
        earlier: Vec<Id>,
        waiting: Vec<Id>,
    }

    struct Continue {
        request_id: RequestId,
        account_id: Id,
        publication: i64,
        generation: i64,
        base_commit: String,
        earlier: Vec<Id>,
        waiting: Vec<Id>,
        reviewed: bool,
        save: i64,
        set_aside: Option<String>,
    }

    struct Stop { request_id: RequestId, generation: i64, }

    struct Note {
        request_id: RequestId,
        text: String,
        publication: i64,
        generation: i64,
        working: bool,
        outdates: Option<Id>,
    }

    struct ResultDecision {
        request_id: RequestId,
        result_id: Id,
        commit: String,
        publication: i64,
        checks: Vec<CheckShown>,
        despite_checks: Option<bool>,
        decision: Verdict,
        note: Option<String>,
    }

    struct CheckShown { name: String, state: CheckState, attempt: i64, }

    struct Reopen {
        request_id: RequestId,
        result_id: Id,
        publication: i64,
        undoes: Vec<Id>,
        closes: Vec<SeenRequest>,
        saves: Vec<SeenSave>,
        note: String,
    }

    struct AddBranch { request_id: RequestId, result_id: Id, branch: String, }

    struct RunChecks { request_id: RequestId, commit: String, checks: Vec<CheckShown>, }

    struct Answer {
        request_id: RequestId,
        version: i64,
        publication: i64,
        wording: Option<i64>,
        response_id: Option<Id>,
        note: Option<String>,
        generation: i64,
        working: bool,
        outdates: Option<Id>,
    }

    struct Take { request_id: RequestId, version: i64, }

    struct AskLead {
        request_id: RequestId,
        version: i64,
        account_id: Id,
        generation: i64,
        working: bool,
        waiting: Vec<Id>,
        reviewed: bool,
    }

    struct SetBudget { request_id: RequestId, budget: BudgetChoice, was: Budget, }
}
