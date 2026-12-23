//! The contract with the page. Every type here, with its explanations, is also written to
//! `web/src/api/generated.ts`, which is all the page knows about them. See `types/page.rs`.
//! `web/src/api/types.ts` lists the routes.

use serde::{Deserialize, Serialize};

#[cfg(test)]
mod page;

/// Made by the Host. Times are ISO 8601 in UTC.
pub type Id = String;

/// How long the title of a new task can be, counted like the `length` of a string in the page.
pub const LONGEST_TITLE: usize = 200;

/// The same for a design. An older one that is longer can still be corrected, but not grow.
pub const LONGEST_DESIGN: usize = 100_000;

/// What the Host sends. Absent values are left out, because the contract has no `null`.
macro_rules! sent {
    ($($(#[$note:meta])* struct $name:ident {
        $($(#[$field_note:meta])* $field:ident: $type:ty,)*
        $(; $($(#[$maybe_note:meta])* $maybe:ident: $maybe_type:ty,)*)?
    })*) => {$(
        $(#[$note])*
        #[derive(Clone, Debug, PartialEq, Eq, Serialize)]
        #[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
        #[serde(rename_all = "camelCase")]
        pub struct $name {
            $($(#[$field_note])* pub $field: $type,)*
            $($(
                $(#[$maybe_note])*
                #[serde(skip_serializing_if = "Option::is_none")]
                pub $maybe: Option<$maybe_type>,
            )*)?
        }
    )*

    #[cfg(test)]
    fn sent(cfg: &ts_rs::Config) -> Vec<page::Declared> {
        vec![$(page::declared::<$name>(cfg),)*]
    }};
}

/// What a client sends. A field the contract does not have is refused.
macro_rules! received {
    ($($(#[$note:meta])* struct $name:ident {
        $($(#[$field_note:meta])* $field:ident: $type:ty,)*
    })*) => {$(
        $(#[$note])*
        #[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
        #[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
        #[serde(rename_all = "camelCase", deny_unknown_fields)]
        pub struct $name { $($(#[$field_note])* pub $field: $type,)* }
    )*

    #[cfg(test)]
    fn received(cfg: &ts_rs::Config) -> Vec<page::Declared> {
        vec![$(page::declared::<$name>(cfg),)*]
    }};
}

macro_rules! words {
    ($($(#[$note:meta])* enum $name:ident { $($word:ident,)* })*) => {$(
        $(#[$note])*
        #[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
        #[cfg_attr(test, derive(ts_rs::TS))]
        #[serde(rename_all = "snake_case")]
        pub enum $name { $($word,)* }

        impl $name {
            pub const ALL: &[Self] = &[$(Self::$word,)*];
        }
    )*

    #[cfg(test)]
    fn words(cfg: &ts_rs::Config) -> Vec<page::Declared> {
        vec![$(page::declared::<$name>(cfg),)*]
    }};
}

words! {
    /// Shown in the Inbox and beside every phase. Worked out by the Host from facts.
    ///
    /// - `blocked`: its design is not approved, or an earlier phase is not done. See `blockedBy`.
    /// - `ready`: can be started.
    /// - `asks`: an open question. See `Task.requests`.
    /// - `stopped`: the worker ended without a result or a question.
    /// - `continue`: an answer, a note or a new design waits for the next worker.
    /// - `result`: a result waits for the owner.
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
    /// `outdated` means that what was on screen is no longer current.
    enum Problem { SignedOut, Forbidden, NotFound, Invalid, Outdated, Blocked, Failed, }
    enum Verdict { Accept, SendBack, }
}

sent! {
    struct Session {
        signed_in: bool,
        ;
        owner: String,
        /// Send as `X-Orchard-CSRF` with every change.
        csrf: String,
        /// Only stand-ins work here, and everything is gone when Orchard stops.
        demo: bool,
    }

    struct Project {
        id: Id,
        name: String,
        /// Absolute path of a local git repository.
        repo: String,
        /// The repository that folder belonged to when the owner connected it. Orchard uses no
        /// other one, even if the folder leads to another one later.
        git: String,
        /// Branch that new work starts from.
        base: String,
        checks: Vec<CheckCommand>,
        open_tasks: i64,
        ;
        /// Absent means every question goes to the owner.
        lead: Lead,
        /// Tasks under way that keep the checks from when their design was approved, because the
        /// project's changed since. Absent if there are none.
        older_checks: Vec<OlderChecks>,
    }

    struct OlderChecks {
        task_id: Id,
        title: String,
        /// These count for the task, and not `Project.checks`.
        checks: Vec<CheckCommand>,
    }

    /// A command that the owner tried before making it a check. Orchard forgets it when it stops.
    struct Trial {
        id: Id,
        check: CheckCommand,
        /// The branch it ran on, and below its newest commit once that is known.
        base: String,
        state: CheckState,
        ;
        commit: String,
        output: String,
    }

    /// Where a folder's branches really are. A `.git` file or link can name any repository.
    struct Repository {
        /// Absolute real path.
        git: String,
        /// If not, the owner has to confirm `git` before the folder is connected.
        inside: bool,
    }

    /// Questions go to the project's Lead first. It cannot decide a design or give permission.
    struct Lead {
        account_id: Id,
        /// A worker's question may start it. Always false on a Claude plan.
        starts_itself: bool,
        status: LeadStatus,
        /// Questions it may still take before the owner acts on the project.
        left: i64,
        /// Asking it needs the owner to say they looked at what its last run did.
        needs_review: bool,
        /// Questions it has not settled yet. Its next run gets them.
        waiting: Vec<Message>,
        ;
        run: Run,
        /// Why a question would skip the Lead now, in plain words.
        detail: String,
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
        /// Newest last. Text is fetched per revision.
        revisions: Vec<RevisionLine>,
        latest: DesignRevision,
        ;
        /// The newest approval, if any. Its number goes up with every approval.
        publication: Publication,
        /// Present when `latest` is newer than the approved revision.
        edit: DesignEdit,
    }

    struct RevisionLine { number: i64, author: String, at: String, }

    struct Publication { number: i64, revision: i64, by: String, at: String, }

    struct DesignRevision {
        number: i64,
        /// Markdown. Show it as inert text: no HTML, images or remote content.
        text: String,
    }

    struct DesignEdit {
        /// Headings of protected sections that changed, such as "Acceptance".
        protected_sections: Vec<String>,
        other_sections: Vec<String>,
        /// Open questions that approving `latest` closes. Send them back with the approval.
        closes: Vec<Id>,
    }

    struct Phase {
        id: Id,
        task_id: Id,
        name: String,
        /// What this phase must do, from the workflow.
        purpose: String,
        /// What must be shown before it counts as finished, from the workflow.
        proof: String,
        /// True for a phase that reports findings and must not change files.
        read_only: bool,
        status: PhaseStatus,
        /// The project's base branch has newer commits than `baseCommit`.
        base_moved: bool,
        /// Continue needs the owner to say they looked at what the last worker did.
        needs_review: bool,
        /// Earlier runs, newest first.
        history: Vec<Run>,
        /// Required checks on the current save. A check with no result yet has none.
        checks: Vec<Check>,
        evidence: Vec<Evidence>,
        /// The accepted results of earlier phases that its next worker is told about, as its
        /// workflow says.
        earlier: Vec<Id>,
        /// Messages the next or current worker has not handled yet.
        waiting: Vec<Message>,
        ;
        blocked_by: String,
        /// The branch that Orchard adds this phase's accepted work to the owner's repository as.
        branch: String,
        /// The exact commit the work started from or would start from.
        base_commit: String,
        run: Run,
        save: Save,
        result: PhaseResult,
        /// Whether the owner's repository has `branch` with the accepted result. Absent before one
        /// is.
        delivery: Delivery,
        /// Set while a new worker cannot start, in plain words.
        handoff_blocked: String,
    }

    struct Run {
        /// Goes up with every worker of the phase. Send it back with Start, Continue and Stop.
        generation: i64,
        account_id: Id,
        started_at: String,
        /// The design approval it worked from, and the revision that approved.
        publication: i64,
        revision: i64,
        ;
        ended_at: String,
        ending: Ending,
        /// One line, such as "Usage limit reached until 23:08".
        detail: String,
        /// Edits it left after its last save, kept apart. Read them with `changes?of=<ref>`.
        set_aside: SetAside,
        /// A folder on this computer with everything it left, because no save could take all of it.
        kept: String,
    }

    struct SetAside { #[serde(rename = "ref")] reference: String, files: i64, }

    struct Save { number: i64, commit: String, note: String, at: String, }

    struct Check {
        name: String,
        state: CheckState,
        commit: String,
        /// Goes up every time it runs on this commit.
        attempt: i64,
        ;
        /// Since when it runs. Absent for one that waits or has ended.
        started_at: String,
        /// The end of its output, bounded. Inert text from the worker's own code.
        output: String,
    }

    struct Evidence {
        claim: String,
        method: String,
        observed: String,
        commit: String,
        /// False if it is for an older commit, or for a result that was sent back, reopened or
        /// overtaken.
        current: bool,
    }

    struct PhaseResult {
        id: Id,
        commit: String,
        /// The approval it was made for. It can be accepted only while that is the current one.
        publication: i64,
        revision: i64,
        summary: String,
        gaps: Vec<String>,
        at: String,
        ;
        decision: Decided,
    }

    struct Decided { kind: ResultVerdict, by: String, at: String, ; note: String, }

    struct Message {
        id: Id,
        /// A decision is the owner's. An interpretation is the Lead's and never overrides the
        /// design.
        kind: MessageKind,
        text: String,
        at: String,
    }

    /// Everything a question needs as plain text, so a terminal can show the same.
    struct HelpRequest {
        id: Id,
        task_id: Id,
        phase_id: Id,
        kind: HelpKind,
        state: HelpState,
        /// Who is expected to answer now. The owner can take it over from the Lead.
        with: With,
        /// Goes up when anything about the question changes: its wording, its recommendation or who
        /// it is with. Send it back with every action on the question.
        version: i64,
        /// Counts from 1, which is the worker's own.
        wordings: i64,
        goal: String,
        situation: String,
        ask: String,
        blocking: bool,
        safe_default: String,
        attempts: Vec<String>,
        options: Vec<HelpOption>,
        /// The design approval this question is about. Older than the current one means outdated.
        publication: i64,
        revision: i64,
        account: String,
        asked_at: String,
        ;
        /// The Lead's words when it passed the question up.
        lead_note: String,
        /// Orchard's own reason why the owner has the question and not the Lead. Nobody else said
        /// it.
        owner_because: String,
        /// What a permission question asks for. The Lead can never answer one that has this.
        requested_scope: String,
        /// The worker's own words, if the Lead put others in their place. Without it all words are
        /// the worker's.
        original: Original,
        recommendation: String,
        /// An interpretation is the Lead's. It settles a routine question and decides nothing.
        answer: Answered,
        /// The Lead's interpretation that the owner replaced.
        corrected: Corrected,
        /// Why it closed without an answer.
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
        /// The chosen option, or without one the words themselves.
        label: String,
        /// Which of the wordings it answers.
        wording: i64,
        by: String,
        at: String,
        ;
        /// Absent if none of the options was chosen, or there were none.
        response_id: Id,
        /// What the chosen option said would follow.
        consequence: String,
        /// What was said beside a chosen option.
        note: String,
        /// What the Lead based it on.
        basis: String,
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
        /// False with `why` when the tool is missing, signed out or at its usage limit. The
        /// Host still takes a start at a limit if the owner taps it. No Lead starts by itself.
        available: bool,
        /// Plain words shown before Start: what it can reach and who pays.
        reach: String,
        pays: String,
        /// Amounts come later. The owner can only choose "not_set" or "no_limit" in the MVP.
        budget: Budget,
        /// "ask" means this account never starts by itself, not even as a Lead.
        starts: Starts,
        ;
        why: String,
/// Present if only its usage limit is in the way, so the owner may try anyway.
        limit: UsageLimit,
    }

    struct UsageLimit {
        /// When it probably resets.
        until: String,
        /// The tool named no time, so this is an hour after the run that hit it.
        guessed: bool,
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
        /// Names exactly these phases and skills. Another one means that the pack was edited.
        fingerprint: String,
        /// Markdown a new design starts from.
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

    /// What a worker or the Lead reported about its tools, its skills or Orchard itself.
    struct Feedback {
        id: Id,
        expected: String,
        observed: String,
        /// What it cost.
        impact: String,
        account: String,
        at: String,
        ;
        reproduction: String,
        hypothesis: String,
        /// Where it came from. Absent if the Lead said it.
        task_id: Id,
        task_title: String,
        phase_id: Id,
        phase_name: String,
    }

    /// Orchard adds the branch itself, after the owner accepted. The worker has no part in it.
    struct Delivery {
        state: DeliveryState,
        /// The name that Orchard added it as, or tries. The same as the phase's `branch`. After the
        /// owner chose `otherName`, it is that one, also for later results. Whether the owner
        /// renamed or deleted it since is not known.
        branch: String,
        ;
        /// Why it failed, in plain words.
        why: String,
        /// Set when it failed. A name of its own for this result, or the usual one if that is what
        /// failed.
        other_name: String,
    }

    struct LogLine { n: i64, at: String, kind: LogKind, text: String, }

    /// Says itself what it compares, so files can never be shown under another commit's name.
    struct Changes {
        /// The commit or set-aside ref that was asked for, exactly as asked.
        of: String,
        from: String,
        /// The commit that `of` names.
        to: String,
        files: Vec<FileChange>,
        /// Files changed beyond the ones listed.
        more: i64,
    }

    struct FileChange {
        path: String,
        added: i64,
        removed: i64,
        ;
        /// Unified diff. Absent when the file is binary or too large.
        patch: String,
    }

    /// Any refusal. Nothing changed. Show `message`, then load the state again.
    struct Refusal { error: Problem, message: String, }

    struct Changed {
        /// Load these again. An empty list means load everything again.
        tasks: Vec<Id>,
        projects: Vec<Id>,
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(deny_unknown_fields)]
pub struct CheckCommand {
    pub name: String,
    /// Program and arguments. Never a shell string.
    pub command: Vec<String>,
    /// It may use this computer's own network. Then it can reach every program that listens
    /// there. If it listens on all addresses itself, other computers can reach it on a Mac.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub loopback: Option<bool>,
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
        /// `Repository.git` as it was on screen. Refused as outdated if the folder leads elsewhere
        /// now.
        git: String,
        base: String,
        checks: Vec<CheckCommand>,
    }

    struct ChangeProject {
        request_id: RequestId,
        name: String,
        base: String,
        /// Tasks whose design is approved keep the checks they have.
        checks: Vec<CheckCommand>,
        /// The settings on screen before the change.
        was: SettingsShown,
    }

    struct SettingsShown { name: String, base: String, checks: Vec<CheckCommand>, }

    /// Lets the project's present checks count for a task that keeps older ones.
    struct RenewChecks {
        request_id: RequestId,
        /// `Project.checks` as on screen.
        checks: Vec<CheckCommand>,
        /// `OlderChecks.checks` as on screen.
        was: Vec<CheckCommand>,
    }

    /// Not a change, so a repeat after a restart of Orchard runs it again.
    struct TryCheck {
        request_id: RequestId,
        check: CheckCommand,
        /// The branch to try it on, which can be one that is not saved yet.
        base: String,
        /// The newest trial on screen. Absent if there is none.
        newest: Option<Id>,
    }

    struct StopTrial { request_id: RequestId, trial_id: Id, }

    struct SetLead {
        request_id: RequestId,
        /// Absent turns the Lead off.
        account_id: Option<Id>,
        starts_itself: bool,
        /// The setting on screen before the change, or absent if there was no Lead.
        was: Option<LeadShown>,
        /// The generation of the Lead's run if one was going on.
        working: Option<i64>,
    }

    struct LeadShown { account_id: Id, starts_itself: bool, }

    struct NewTask {
        request_id: RequestId,
        title: String,
        outcome: String,
        workflow: Id,
        /// `Workflow.fingerprint` as it was on screen.
        fingerprint: String,
        design: String,
    }

    struct NewRevision {
        request_id: RequestId,
        text: String,
        /// The revision on screen when editing started.
        after: i64,
    }

    struct Approval {
        request_id: RequestId,
        revision: i64,
        /// The newest revision on screen. Approving an older one is possible, but never by
        /// accident.
        newest: i64,
        /// The publication number on screen, or 0.
        publication: i64,
        closes: Vec<SeenRequest>,
        /// The workers this stops, and the undecided results it makes outdated.
        stops: Vec<SeenWorker>,
        outdates: Vec<Id>,
    }

    /// A question exactly as it was on screen.
    struct SeenRequest { id: Id, version: i64, }

    /// A worker exactly as it was on screen.
    struct SeenWorker { phase_id: Id, generation: i64, }

    /// A phase's newest save as it was on screen.
    struct SeenSave { phase_id: Id, number: i64, }

    struct Start {
        request_id: RequestId,
        account_id: Id,
        publication: i64,
        /// The newest generation on screen, or 0.
        generation: i64,
        /// The commit it would start from, as shown.
        base_commit: String,
        /// What the next worker gets, as shown.
        earlier: Vec<Id>,
        waiting: Vec<Id>,
    }

    struct Continue {
        request_id: RequestId,
        account_id: Id,
        publication: i64,
        /// The newest generation on screen, or 0.
        generation: i64,
        /// The commit it would start from, as shown.
        base_commit: String,
        /// What the next worker gets, as shown.
        earlier: Vec<Id>,
        waiting: Vec<Id>,
        /// The owner looked at what the last worker did.
        reviewed: bool,
        /// The newest save and set-aside edits on screen.
        save: i64,
        set_aside: Option<String>,
    }

    struct Stop { request_id: RequestId, generation: i64, }

    /// Goes to who is shown. Refused if someone else would get the owner's words now.
    struct Note {
        request_id: RequestId,
        text: String,
        publication: i64,
        /// The phase's newest worker, or 0, and whether it was at work.
        generation: i64,
        working: bool,
        outdates: Option<Id>,
    }

    struct ResultDecision {
        request_id: RequestId,
        result_id: Id,
        commit: String,
        publication: i64,
        /// Every required check and its state as shown. "outdated" if any of them differs now.
        checks: Vec<SeenCheck>,
        /// Needed to accept while a check failed, is missing or is still running.
        despite_checks: Option<bool>,
        decision: Verdict,
        note: Option<String>,
    }

    /// A check of the project as it was on screen. One that did not run yet waits, with attempt 0.
    struct SeenCheck { name: String, state: CheckState, attempt: i64, }

    struct Reopen {
        request_id: RequestId,
        /// The accepted result being reopened.
        result_id: Id,
        /// The approval on screen, for which the next worker redoes the phase.
        publication: i64,
        /// Accepted results of later phases that this undoes, as shown.
        undoes: Vec<Id>,
        /// Open questions and newest saves of later phases that this discards, as shown.
        closes: Vec<SeenRequest>,
        saves: Vec<SeenSave>,
        note: String,
    }

    /// Adds one accepted result to the owner's repository.
    struct AddBranch {
        request_id: RequestId,
        result_id: Id,
        /// The name on the button: `branch` or `otherName` of the `Delivery` on screen.
        branch: String,
    }

    struct RunChecks {
        request_id: RequestId,
        /// The newest save, and what every required check said about it.
        commit: String,
        checks: Vec<SeenCheck>,
    }

    /// Stops this one check. The project's others go on. The owner can run it again later.
    struct StopCheck {
        request_id: RequestId,
        /// The save it runs on.
        commit: String,
        name: String,
        attempt: i64,
    }

    /// Goes to who is shown. Refused if someone else would get the owner's words now.
    struct Answer {
        request_id: RequestId,
        version: i64,
        publication: i64,
        /// 1 answers what the worker asked in its own words. Absent for the newest wording.
        wording: Option<i64>,
        /// Absent for "none of these", which needs a note.
        response_id: Option<Id>,
        note: Option<String>,
        /// The phase's newest worker, or 0, and whether it was at work.
        generation: i64,
        working: bool,
        outdates: Option<Id>,
    }

    struct Take { request_id: RequestId, version: i64, }

    struct AskLead {
        request_id: RequestId,
        version: i64,
        account_id: Id,
        /// The Lead's newest generation on screen, or 0.
        generation: i64,
        /// That run was still going on, so the question goes to it and nothing starts.
        working: bool,
        waiting: Vec<Id>,
        /// The owner looked at what the Lead's last run did.
        reviewed: bool,
    }

    struct SetBudget {
        request_id: RequestId,
        budget: BudgetChoice,
        /// The setting on screen before the change.
        was: Budget,
    }
}
