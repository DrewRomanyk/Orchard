// The contract between the Host and the client. The Host decides. The client shows and asks.
// Every ID is a string the Host made. Times are ISO 8601 in UTC.

export type Id = string;

/** Shown in the Inbox and beside every phase. Worked out by the Host from facts. */
export type PhaseStatus =
  | "blocked" // Its design is not approved, or an earlier phase is not done. See `blockedBy`.
  | "ready" // Can be started.
  | "working"
  | "asks" // An open question. See `Task.requests`.
  | "stopped" // The worker ended without a result or a question.
  | "result" // A result waits for the owner.
  | "done";

export interface Session {
  signedIn: boolean;
  owner?: string;
  /** Send as `X-Orchard-CSRF` with every change. */
  csrf?: string;
}

export interface Project {
  id: Id;
  name: string;
  /** Absolute path of a local git repository. */
  repo: string;
  /** Branch that new work starts from. */
  base: string;
  checks: CheckCommand[];
  openTasks: number;
  /** Absent means every question goes to the owner. */
  lead?: Lead;
}

/** Questions go to the project's Lead first. It cannot decide a design or give permission. */
export interface Lead {
  accountId: Id;
  /** A worker's question may start it. Always false on a Claude plan. */
  startsItself: boolean;
  status: "idle" | "working" | "stopped";
  run?: Run;
  /** Why the last question skipped the Lead, in plain words. */
  detail?: string;
}

export interface CheckCommand {
  name: string;
  /** Program and arguments. Never a shell string. */
  command: string[];
}

export interface TaskSummary {
  id: Id;
  projectId: Id;
  title: string;
  workflow: string;
  updatedAt: string;
  phases: { id: Id; name: string; status: PhaseStatus }[];
}

export interface Task extends TaskSummary {
  outcome: string;
  design: Design;
  phaseDetails: Phase[];
  requests: HelpRequest[];
}

export interface Design {
  id: Id;
  title: string;
  /** Newest last. Text is fetched per revision. */
  revisions: { number: number; author: string; at: string }[];
  /** The newest approval, if any. Its number goes up with every approval. */
  publication?: Publication;
  latest: DesignRevision;
  /** Present when `latest` is newer than the approved revision. */
  edit?: DesignEdit;
}

export interface Publication {
  number: number;
  revision: number;
  by: string;
  at: string;
}

export interface DesignRevision {
  number: number;
  /** Markdown. Show it as inert text: no HTML, images or remote content. */
  text: string;
}

export interface DesignEdit {
  /** Headings of protected sections that changed, such as "Acceptance". */
  protectedSections: string[];
  otherSections: string[];
  /** Open questions that approving `latest` closes. Send them back with the approval. */
  closes: Id[];
}

export interface Phase {
  id: Id;
  taskId: Id;
  name: string;
  /** What this phase must do, from the workflow. */
  purpose: string;
  /** True for a phase that reports findings and must not change files. */
  readOnly: boolean;
  status: PhaseStatus;
  blockedBy?: string;
  run?: Run;
  /** Earlier runs, newest first. */
  history: Run[];
  save?: Save;
  /** Required checks on the current save. A check with no result yet has none. */
  checks: Check[];
  evidence: Evidence[];
  result?: PhaseResult;
  /** Messages the next or current worker has not handled yet. */
  waiting: Message[];
  /** Set while a new worker cannot start, in plain words. */
  handoffBlocked?: string;
}

export interface Run {
  /** Goes up with every worker of the phase. Send it back with Start, Continue and Stop. */
  generation: number;
  accountId: Id;
  startedAt: string;
  endedAt?: string;
  ending?: "finished" | "asked" | "stopped" | "failed" | "lost";
  /** One line, such as "Usage limit reached until 23:08". */
  detail?: string;
}

export interface Save {
  number: number;
  commit: string;
  note: string;
  at: string;
  /** Edits a replaced worker left after its last save, kept apart. */
  setAside?: { ref: string; files: number };
}

export interface Check {
  name: string;
  state: "waiting" | "running" | "pass" | "fail" | "cancelled" | "skipped" | "unknown";
}

export interface Evidence {
  claim: string;
  method: string;
  observed: string;
  commit: string;
  /** Evidence for an older commit is shown as outdated. */
  current: boolean;
}

export interface PhaseResult {
  id: Id;
  commit: string;
  summary: string;
  gaps: string[];
  at: string;
  decision?: { kind: "accepted" | "sent_back"; by: string; at: string; note?: string };
}

export interface Message {
  id: Id;
  kind: "answer" | "note" | "check" | "design";
  text: string;
  at: string;
}

/** Everything a question needs as plain text, so a terminal can show the same. */
export interface HelpRequest {
  id: Id;
  taskId: Id;
  phaseId: Id;
  kind: "clarification" | "decision" | "permission" | "dependency" | "environment" | "failure";
  state: "open" | "answered" | "closed";
  /** Who is expected to answer now. The owner can take it over from the Lead. */
  with: "lead" | "owner";
  /** The Lead's words when it passed the question up. */
  leadNote?: string;
  /** Goes up when the wording changes. Older wordings stay readable. */
  version: number;
  wordings: number;
  goal: string;
  situation: string;
  ask: string;
  blocking: boolean;
  safeDefault: string;
  recommendation?: string;
  attempts: string[];
  options: { responseId: Id; label: string; consequence: string }[];
  /** The design approval this question is about. Older than the current one means outdated. */
  publication: number;
  account: string;
  askedAt: string;
  /** An interpretation is the Lead's. It settles a routine question and decides nothing. */
  answer?: {
    kind: "decision" | "interpretation";
    responseId?: Id;
    label: string;
    note?: string;
    /** What the Lead based it on. */
    basis?: string;
    by: string;
    at: string;
  };
  /** Why it closed without an answer. */
  closedBecause?: string;
}

export interface InboxItem {
  id: Id;
  section: "needs_you" | "working" | "waiting" | "settled";
  kind: "question" | "result" | "stopped" | "approve_design" | "start" | "working" | "waiting" | "lead_answered" | "done";
  title: string;
  detail: string;
  taskId: Id;
  phaseId?: Id;
  requestId?: Id;
  project: string;
  at: string;
}

export interface Inbox {
  items: InboxItem[];
}

export interface Account {
  id: Id;
  name: string;
  kind: "stand_in" | "codex" | "antigravity" | "claude";
  /** False with `why` when the tool is missing or signed out. */
  available: boolean;
  why?: string;
  /** Plain words shown before Start: what it can reach and who pays. */
  reach: string;
  pays: string;
  budget: "not_set" | "no_limit" | "left" | "spent";
  /** "ask" means this account never starts by itself, not even as a Lead. */
  starts: "ask" | "balanced";
}

export interface Pack {
  name: string;
  version: string;
  description: string;
  skills: { name: string; description: string }[];
  workflows: Workflow[];
}

export interface Workflow {
  id: Id;
  name: string;
  description: string;
  /** Markdown a new design starts from. */
  designTemplate: string;
  phases: { name: string; purpose: string; readOnly: boolean; skills: string[] }[];
}

export interface LogLine {
  n: number;
  at: string;
  kind: "said" | "ran" | "edited" | "orchard" | "problem";
  text: string;
}

export interface FileChange {
  path: string;
  added: number;
  removed: number;
  /** Unified diff. Absent when the file is binary or too large. */
  patch?: string;
}

/** Any refusal. Nothing changed. Show `message`, then load the state again. */
export interface Refusal {
  error:
    | "signed_out"
    | "forbidden"
    | "not_found"
    | "invalid"
    | "outdated" // What was on screen is no longer current.
    | "blocked"
    | "failed";
  message: string;
}

/**
 * GET    /api/session                      Session
 * POST   /api/session            {code}    Session
 * DELETE /api/session
 * GET    /api/inbox                        Inbox
 * GET    /api/projects                     Project[]
 * POST   /api/projects           NewProject → Project
 * GET    /api/projects/:id/tasks           TaskSummary[]
 * POST   /api/projects/:id/tasks NewTask → Task
 * GET    /api/tasks/:id                    Task
 * GET    /api/tasks/:id/design/:revision   DesignRevision
 * POST   /api/tasks/:id/design   NewRevision → Task
 * POST   /api/tasks/:id/approve  Approval → Task
 * POST   /api/phases/:id/start   Start → Task
 * POST   /api/phases/:id/continue Continue → Task
 * POST   /api/phases/:id/stop    {generation} → Task
 * POST   /api/phases/:id/notes   {text} → Task
 * POST   /api/phases/:id/result  ResultDecision → Task
 * GET    /api/phases/:id/log?after=n       LogLine[]
 * GET    /api/phases/:id/changes           FileChange[]
 * POST   /api/requests/:id/answer Answer → Task
 * POST   /api/requests/:id/take  {version} → Task    The owner takes it over from the Lead
 * POST   /api/requests/:id/ask-lead {version} → Task Starts the Lead for it, on the owner's tap
 * POST   /api/projects/:id/lead  SetLead → Project
 * GET    /api/accounts                     Account[]
 * POST   /api/accounts/:id/budget {budget: "not_set" | "no_limit"} → Account
 * GET    /api/packs                        Pack[]
 * GET    /api/events                       Server-sent events: `id` is a cursor, `data` is Changed
 *
 * Every POST answers a repeat of the same request with the same result, and refuses with
 * "outdated" (HTTP 409) if the expected values no longer hold.
 */
export interface Changed {
  /** Load these again. An empty list means load everything again. */
  tasks: Id[];
}

export interface NewProject {
  name: string;
  repo: string;
  base: string;
  checks: CheckCommand[];
}

export interface SetLead {
  /** Absent turns the Lead off. */
  accountId?: Id;
  startsItself: boolean;
}

export interface NewTask {
  /** Made by the client, so a repeated request creates one task. */
  requestId: string;
  title: string;
  outcome: string;
  workflow: Id;
  design: string;
}

export interface NewRevision {
  text: string;
  /** The revision on screen when editing started. */
  after: number;
}

export interface Approval {
  revision: number;
  /** The publication number on screen, or 0. */
  publication: number;
  closes: Id[];
}

export interface Start {
  accountId: Id;
  publication: number;
  /** The newest generation on screen, or 0. */
  generation: number;
}

export interface Continue extends Start {
  /** The owner looked at what the last worker did. */
  reviewed: boolean;
}

export interface ResultDecision {
  resultId: Id;
  commit: string;
  decision: "accept" | "send_back";
  note?: string;
}

export interface Answer {
  version: number;
  publication: number;
  /** Absent for "none of these", which needs a note. */
  responseId?: Id;
  note?: string;
}
