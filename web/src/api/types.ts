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
  | "continue" // An answer, a note or a new design waits for the next worker.
  | "result" // A result waits for the owner.
  | "done";

export interface Session {
  signedIn: boolean;
  owner?: string;
  /** Send as `X-Orchard-CSRF` with every change. */
  csrf?: string;
  /** Only stand-ins work here, and everything is gone when Orchard stops. */
  demo?: boolean;
}

export interface Project {
  id: Id;
  name: string;
  /** Absolute path of a local git repository. */
  repo: string;
  /**
   * The repository that folder belonged to when the owner connected it. Orchard uses no other one,
   * even if the folder leads to another one later.
   */
  git: string;
  /** Branch that new work starts from. */
  base: string;
  checks: CheckCommand[];
  openTasks: number;
  /** Absent means every question goes to the owner. */
  lead?: Lead;
}

/** Where a folder's branches really are. A `.git` file or link can name any repository. */
export interface Repository {
  /** Absolute real path. */
  git: string;
  /** If not, the owner has to confirm `git` before the folder is connected. */
  inside: boolean;
}

/** Questions go to the project's Lead first. It cannot decide a design or give permission. */
export interface Lead {
  accountId: Id;
  /** A worker's question may start it. Always false on a Claude plan. */
  startsItself: boolean;
  status: "idle" | "working" | "stopped";
  run?: Run;
  /** Questions it may still take before the owner acts on the project. */
  left: number;
  /** Asking it needs the owner to say they looked at what its last run did. */
  needsReview: boolean;
  /** Questions it has not settled yet. Its next run gets them. */
  waiting: Message[];
  /** Why a question would skip the Lead now, in plain words. */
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

/** A question exactly as it was on screen. */
export interface SeenRequest {
  id: Id;
  version: number;
}

/** A worker exactly as it was on screen. */
export interface SeenWorker {
  phaseId: Id;
  generation: number;
}

/** A phase's newest save as it was on screen. */
export interface SeenSave {
  phaseId: Id;
  number: number;
}

export interface Phase {
  id: Id;
  taskId: Id;
  name: string;
  /** What this phase must do, from the workflow. */
  purpose: string;
  /** What must be shown before it counts as finished, from the workflow. */
  proof: string;
  /** True for a phase that reports findings and must not change files. */
  readOnly: boolean;
  status: PhaseStatus;
  blockedBy?: string;
  /**
   * The branch that Orchard adds this phase's accepted work to the owner's repository as, and
   * the exact commit the work started from or would start from.
   */
  branch?: string;
  baseCommit?: string;
  /** The project's base branch has newer commits than `baseCommit`. */
  baseMoved: boolean;
  /** Continue needs the owner to say they looked at what the last worker did. */
  needsReview: boolean;
  run?: Run;
  /** Earlier runs, newest first. */
  history: Run[];
  save?: Save;
  /** Required checks on the current save. A check with no result yet has none. */
  checks: Check[];
  evidence: Evidence[];
  /** The accepted results of earlier phases that its next worker is told about, as its workflow says. */
  earlier: Id[];
  result?: PhaseResult;
  /** Whether the owner's repository has `branch` with the accepted result. Absent before one is. */
  delivery?: Delivery;
  /** Messages the next or current worker has not handled yet. */
  waiting: Message[];
  /** Set while a new worker cannot start, in plain words. */
  handoffBlocked?: string;
}

/** Orchard adds the branch itself, after the owner accepted. The worker has no part in it. */
export interface Delivery {
  state: "waiting" | "delivered" | "failed";
  /**
   * The name that Orchard added it as, or tries. The same as the phase's `branch`. After the owner chose `otherName`, it
   * is that one, also for later results. Whether the owner renamed or deleted it since is not known.
   */
  branch: string;
  /** Why it failed, in plain words. */
  why?: string;
  /** Set when it failed. A name of its own for this result, or the usual one if that is what failed. */
  otherName?: string;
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
  /** The design approval it worked from, and the revision that approved. */
  publication: number;
  revision: number;
  /** Edits it left after its last save, kept apart. Read them with `changes?of=<ref>`. */
  setAside?: { ref: string; files: number };
  /** A folder on this computer with everything it left, because no save could take all of it. */
  kept?: string;
}

export interface Save {
  number: number;
  commit: string;
  note: string;
  at: string;
}

export interface Check {
  name: string;
  state: "waiting" | "running" | "pass" | "fail" | "cancelled" | "skipped" | "unknown";
  commit: string;
  /** Goes up every time it runs on this commit. */
  attempt: number;
  /** The end of its output, bounded. Inert text from the worker's own code. */
  output?: string;
}

export interface Evidence {
  claim: string;
  method: string;
  observed: string;
  commit: string;
  /** False if it is for an older commit, or for a result that was sent back, reopened or overtaken. */
  current: boolean;
}

export interface PhaseResult {
  id: Id;
  commit: string;
  /** The approval it was made for. It can be accepted only while that is the current one. */
  publication: number;
  revision: number;
  summary: string;
  gaps: string[];
  at: string;
  decision?: { kind: "accepted" | "sent_back"; by: string; at: string; note?: string };
}

export interface Message {
  id: Id;
  /** A decision is the owner's. An interpretation is the Lead's and never overrides the design. */
  kind: "decision" | "interpretation" | "note" | "check" | "design" | "question";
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
  /** Orchard's own reason why the owner has the question and not the Lead. Nobody else said it. */
  ownerBecause?: string;
  /**
   * Goes up when anything about the question changes: its wording, its recommendation or who it is
   * with. Send it back with every action on the question.
   */
  version: number;
  /** Counts from 1, which is the worker's own. */
  wordings: number;
  /** The worker's own words, if the Lead put others in their place. Without it all words are the worker's. */
  original?: Pick<HelpRequest, "goal" | "situation" | "ask" | "safeDefault" | "recommendation" | "attempts" | "options">;
  /** What a permission question asks for. The Lead can never answer one that has this. */
  requestedScope?: string;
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
  revision: number;
  account: string;
  askedAt: string;
  /** An interpretation is the Lead's. It settles a routine question and decides nothing. */
  answer?: {
    kind: "decision" | "interpretation";
    /** Which of the wordings it answers. */
    wording: number;
    /** Absent if none of the options was chosen, or there were none. */
    responseId?: Id;
    /** The chosen option, or without one the words themselves. */
    label: string;
    /** What the chosen option said would follow. */
    consequence?: string;
    /** What was said beside a chosen option. */
    note?: string;
    /** What the Lead based it on. */
    basis?: string;
    by: string;
    at: string;
  };
  /** The Lead's interpretation that the owner replaced. */
  corrected?: { label: string; note?: string; at: string };
  /** Why it closed without an answer. */
  closedBecause?: string;
}

export interface InboxItem {
  id: Id;
  section: "needs_you" | "working" | "waiting" | "settled";
  kind: "question" | "result" | "stopped" | "continue" | "approve_design" | "start" | "working" | "waiting" | "lead_answered" | "done" | "branch";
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
  /** Amounts come later. The owner can only choose "not_set" or "no_limit" in the MVP. */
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
  version: string;
  description: string;
  /** Names exactly these phases and skills. Another one means that the pack was edited. */
  fingerprint: string;
  /** Markdown a new design starts from. */
  designTemplate: string;
  phases: { name: string; purpose: string; proof: string; readOnly: boolean; skills: string[] }[];
}

/** What a worker or the Lead reported about its tools, its skills or Orchard itself. */
export interface Feedback {
  id: Id;
  expected: string;
  observed: string;
  /** What it cost. */
  impact: string;
  reproduction?: string;
  hypothesis?: string;
  account: string;
  at: string;
  /** Where it came from. Absent if the Lead said it. */
  taskId?: Id;
  taskTitle?: string;
  phaseId?: Id;
  phaseName?: string;
}

export interface LogLine {
  n: number;
  at: string;
  kind: "said" | "ran" | "edited" | "orchard" | "problem";
  text: string;
}

/** Says itself what it compares, so files can never be shown under another commit's name. */
export interface Changes {
  /** The commit or set-aside ref that was asked for, exactly as asked. */
  of: string;
  from: string;
  /** The commit that `of` names. */
  to: string;
  files: FileChange[];
  /** Files changed beyond the ones listed. */
  more: number;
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
 * GET    /api/repository?folder=x          Repository  To look at before connecting that folder
 * GET    /api/projects/:id/tasks           TaskSummary[]
 * POST   /api/projects/:id/tasks NewTask → Task
 * GET    /api/tasks/:id                    Task
 * GET    /api/tasks/:id/design/:revision   DesignRevision
 * POST   /api/tasks/:id/design   NewRevision → Task
 * POST   /api/tasks/:id/approve  Approval → Task
 * POST   /api/phases/:id/start   Start → Task
 * POST   /api/phases/:id/continue Continue → Task
 * POST   /api/phases/:id/stop    {generation} → Task
 * POST   /api/phases/:id/notes   Note → Task
 * POST   /api/phases/:id/result  ResultDecision → Task
 * POST   /api/phases/:id/reopen  Reopen → Task
 * POST   /api/phases/:id/checks  RunChecks → Task    Runs the checks again on that commit
 * POST   /api/phases/:id/branch  AddBranch → Task     Tries again now to add that accepted result, and no other
 * GET    /api/phases/:id/log               LogLine[]   The newest 500, oldest first. See below.
 * GET    /api/phases/:id/changes?of=x      Changes     x is one exact commit or set-aside ref. Never "the latest".
 * POST   /api/requests/:id/answer Answer → Task        Also corrects the Lead's interpretation
 * POST   /api/requests/:id/take  {version} → Task    The owner takes it over from the Lead
 * POST   /api/requests/:id/ask-lead AskLead → Task     Starts the Lead for it, on the owner's tap
 * POST   /api/projects/:id/lead  SetLead → Project
 * POST   /api/projects/:id/lead/stop {generation} → Project
 * GET    /api/projects/:id/lead/log        LogLine[]   The same for the Lead
 * GET    /api/projects/:id/lead/notes      Changes
 * GET    /api/projects/:id/feedback        Feedback[], newest first
 * GET    /api/accounts                     Account[]
 * POST   /api/accounts/:id/budget SetBudget → Account
 * GET    /api/packs                        Pack[]
 * GET    /api/events                       Server-sent events: `id` is a cursor, `data` is Changed
 *
 * Every POST body except the sign-in also carries `requestId`, made by the client for one tap.
 * A repeat with the same ID changes nothing and answers with the current state. Otherwise a
 * POST is refused with "outdated" (HTTP 409) if the expected values no longer hold. The table in
 * docs/decisions/005-join.md names them for every route.
 *
 * `outdates` names a result that waits for the owner and that the change makes outdated. `waiting`
 * names the messages that the next worker or the Lead gets. A result of a check never refuses a tap.
 *
 * A log answers with at most 500 lines at a time. `?after=n` asks for the ones after line n, and
 * `?before=n` for the ones right before it. Line 1 is the first one.
 *
 * The event stream without a cursor first sends an empty `Changed`, which means load everything.
 * It also sends an event named "ping" every 15 seconds. A client that hears nothing for 40 seconds
 * counts as offline.
 */
export interface Changed {
  /** Load these again. An empty list means load everything again. */
  tasks: Id[];
  projects: Id[];
}

/** In every POST body except the sign-in. */
export interface Command {
  requestId: string;
}

export interface NewProject extends Command {
  name: string;
  repo: string;
  /** `Repository.git` as it was on screen. Refused as outdated if the folder leads elsewhere now. */
  git: string;
  base: string;
  checks: CheckCommand[];
}

export interface SetBudget extends Command {
  budget: "not_set" | "no_limit";
  /** The setting on screen before the change. */
  was: Account["budget"];
}

export interface SetLead extends Command {
  /** Absent turns the Lead off. */
  accountId?: Id;
  startsItself: boolean;
  /** The setting on screen before the change, or absent if there was no Lead. */
  was?: { accountId: Id; startsItself: boolean };
  /** The generation of the Lead's run if one was going on. */
  working?: number;
}

export interface NewTask extends Command {
  title: string;
  outcome: string;
  workflow: Id;
  /** `Workflow.fingerprint` as it was on screen. */
  fingerprint: string;
  design: string;
}

export interface NewRevision extends Command {
  text: string;
  /** The revision on screen when editing started. */
  after: number;
}

export interface Approval extends Command {
  revision: number;
  /** The newest revision on screen. Approving an older one is possible, but never by accident. */
  newest: number;
  /** The publication number on screen, or 0. */
  publication: number;
  closes: SeenRequest[];
  /** The workers this stops, and the undecided results it makes outdated. */
  stops: SeenWorker[];
  outdates: Id[];
}

export interface Start extends Command {
  accountId: Id;
  publication: number;
  /** The newest generation on screen, or 0. */
  generation: number;
  /** The commit it would start from, as shown. */
  baseCommit: string;
  /** What the next worker gets, as shown. */
  earlier: Id[];
  waiting: Id[];
}

export interface Continue extends Start {
  /** The owner looked at what the last worker did. */
  reviewed: boolean;
  /** The newest save and set-aside edits on screen. */
  save: number;
  setAside?: string;
}

export interface AskLead extends Command {
  version: number;
  accountId: Id;
  /** The Lead's newest generation on screen, or 0. */
  generation: number;
  /** That run was still going on, so the question goes to it and nothing starts. */
  working: boolean;
  waiting: Id[];
  /** The owner looked at what the Lead's last run did. */
  reviewed: boolean;
}

export interface Reopen extends Command {
  /** The accepted result being reopened. */
  resultId: Id;
  /** The approval on screen, for which the next worker redoes the phase. */
  publication: number;
  /** Accepted results of later phases that this undoes, as shown. */
  undoes: Id[];
  /** Open questions and newest saves of later phases that this discards, as shown. */
  closes: SeenRequest[];
  saves: SeenSave[];
  note: string;
}

/** A check of the project as it was on screen. One that did not run yet waits, with attempt 0. */
export interface SeenCheck {
  name: string;
  state: Check["state"];
  attempt: number;
}

/** Adds one accepted result to the owner's repository. */
export interface AddBranch extends Command {
  resultId: Id;
  /** The name on the button: `branch` or `otherName` of the `Delivery` on screen. */
  branch: string;
}

export interface RunChecks extends Command {
  /** The newest save, and what every required check said about it. */
  commit: string;
  checks: SeenCheck[];
}

export interface ResultDecision extends Command {
  resultId: Id;
  commit: string;
  publication: number;
  /** Every required check and its state as shown. "outdated" if any of them differs now. */
  checks: SeenCheck[];
  /** Needed to accept while a check failed, is missing or is still running. */
  despiteChecks?: boolean;
  decision: "accept" | "send_back";
  note?: string;
}

/** Who gets the owner's words, as shown. Refused if someone else would get them now. */
export interface Receiver extends Command {
  /** The phase's newest worker, or 0, and whether it was at work. */
  generation: number;
  working: boolean;
  outdates?: Id;
}

export interface Note extends Receiver {
  text: string;
  publication: number;
}

export interface Answer extends Receiver {
  version: number;
  publication: number;
  /** 1 answers what the worker asked in its own words. Absent for the newest wording. */
  wording?: number;
  /** Absent for "none of these", which needs a note. */
  responseId?: Id;
  note?: string;
}
