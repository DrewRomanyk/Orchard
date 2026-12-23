// Written from crates/host/src/types.rs. Do not edit it here. The top of crates/host/src/types/page.rs
// says how to write it again.

/** What the Host refuses is longer than this, by `length`. Say it before the tap. */
export const LONGEST_TITLE = 200;
export const LONGEST_DESIGN = 100000;

export type Account = {
  id: string,
  name: string,
  kind: AccountKind,
  /**
   * False with `why` when the tool is missing, signed out or at its usage limit. The
   * Host still takes a start at a limit if the owner taps it. No Lead starts by itself.
   */
  available: boolean,
  /** Plain words shown before Start: what it can reach and who pays. */
  reach: string,
  pays: string,
  /** Amounts come later. The owner can only choose "not_set" or "no_limit" in the MVP. */
  budget: Budget,
  /** "ask" means this account never starts by itself, not even as a Lead. */
  starts: Starts,
  why?: string,
  /** Present if only its usage limit is in the way, so the owner may try anyway. */
  limit?: UsageLimit,
};

export type AccountKind = "stand_in" | "codex" | "antigravity" | "claude";

/** Adds one accepted result to the owner's repository. */
export type AddBranch = {
  requestId: string,
  resultId: string,
  /** The name on the button: `branch` or `otherName` of the `Delivery` on screen. */
  branch: string,
};

/** Goes to who is shown. Refused if someone else would get the owner's words now. */
export type Answer = {
  requestId: string,
  version: number,
  publication: number,
  /** 1 answers what the worker asked in its own words. Absent for the newest wording. */
  wording?: number,
  /** Absent for "none of these", which needs a note. */
  responseId?: string,
  note?: string,
  /** The phase's newest worker, or 0, and whether it was at work. */
  generation: number,
  working: boolean,
  outdates?: string,
};

export type AnswerKind = "decision" | "interpretation";

export type Answered = {
  kind: AnswerKind,
  /** The chosen option, or without one the words themselves. */
  label: string,
  /** Which of the wordings it answers. */
  wording: number,
  by: string,
  at: string,
  /** Absent if none of the options was chosen, or there were none. */
  responseId?: string,
  /** What the chosen option said would follow. */
  consequence?: string,
  /** What was said beside a chosen option. */
  note?: string,
  /** What the Lead based it on. */
  basis?: string,
};

export type Approval = {
  requestId: string,
  revision: number,
  /**
   * The newest revision on screen. Approving an older one is possible, but never by
   * accident.
   */
  newest: number,
  /** The publication number on screen, or 0. */
  publication: number,
  closes: Array<SeenRequest>,
  /** The workers this stops, and the undecided results it makes outdated. */
  stops: Array<SeenWorker>,
  outdates: Array<string>,
};

export type AskLead = {
  requestId: string,
  version: number,
  accountId: string,
  /** The Lead's newest generation on screen, or 0. */
  generation: number,
  /** That run was still going on, so the question goes to it and nothing starts. */
  working: boolean,
  waiting: Array<string>,
  /** The owner looked at what the Lead's last run did. */
  reviewed: boolean,
};

export type Budget = "not_set" | "no_limit" | "left" | "spent";

/** The two amounts an owner can choose in the MVP. */
export type BudgetChoice = "not_set" | "no_limit";

export type ChangeProject = {
  requestId: string,
  name: string,
  base: string,
  /** Tasks whose design is approved keep the checks they have. */
  checks: Array<CheckCommand>,
  /** The settings on screen before the change. */
  was: SettingsShown,
};

export type Changed = {
  /** Load these again. An empty list means load everything again. */
  tasks: Array<string>,
  projects: Array<string>,
};

/** Says itself what it compares, so files can never be shown under another commit's name. */
export type Changes = {
  /** The commit or set-aside ref that was asked for, exactly as asked. */
  of: string,
  from: string,
  /** The commit that `of` names. */
  to: string,
  files: Array<FileChange>,
  /** Files changed beyond the ones listed. */
  more: number,
};

export type Check = {
  name: string,
  state: CheckState,
  commit: string,
  /** Goes up every time it runs on this commit. */
  attempt: number,
  /** Since when it runs. Absent for one that waits or has ended. */
  startedAt?: string,
  /** The end of its output, bounded. Inert text from the worker's own code. */
  output?: string,
};

export type CheckCommand = {
  name: string,
  /** Program and arguments. Never a shell string. */
  command: Array<string>,
  /**
   * It may use this computer's own network. Then it can reach every program that listens
   * there. If it listens on all addresses itself, other computers can reach it on a Mac.
   */
  loopback?: boolean,
};

export type CheckState = "waiting" | "running" | "pass" | "fail" | "cancelled" | "skipped" | "unknown";

export type Continue = {
  requestId: string,
  accountId: string,
  publication: number,
  /** The newest generation on screen, or 0. */
  generation: number,
  /** The commit it would start from, as shown. */
  baseCommit: string,
  /** What the next worker gets, as shown. */
  earlier: Array<string>,
  waiting: Array<string>,
  /** The owner looked at what the last worker did. */
  reviewed: boolean,
  /** The newest save and set-aside edits on screen. */
  save: number,
  setAside?: string,
};

export type Corrected = {
  label: string,
  at: string,
  note?: string,
};

export type Decided = {
  kind: ResultVerdict,
  by: string,
  at: string,
  note?: string,
};

/** Orchard adds the branch itself, after the owner accepted. The worker has no part in it. */
export type Delivery = {
  state: DeliveryState,
  /**
   * The name that Orchard added it as, or tries. The same as the phase's `branch`. After the
   * owner chose `otherName`, it is that one, also for later results. Whether the owner
   * renamed or deleted it since is not known.
   */
  branch: string,
  /** Why it failed, in plain words. */
  why?: string,
  /**
   * Set when it failed. A name of its own for this result, or the usual one if that is what
   * failed.
   */
  otherName?: string,
};

export type DeliveryState = "waiting" | "delivered" | "failed";

export type Design = {
  id: string,
  title: string,
  /** Newest last. Text is fetched per revision. */
  revisions: Array<RevisionLine>,
  latest: DesignRevision,
  /** The newest approval, if any. Its number goes up with every approval. */
  publication?: Publication,
  /** Present when `latest` is newer than the approved revision. */
  edit?: DesignEdit,
};

export type DesignEdit = {
  /** Headings of protected sections that changed, such as "Acceptance". */
  protectedSections: Array<string>,
  otherSections: Array<string>,
  /** Open questions that approving `latest` closes. Send them back with the approval. */
  closes: Array<string>,
};

export type DesignRevision = {
  number: number,
  /** Markdown. Show it as inert text: no HTML, images or remote content. */
  text: string,
};

export type Ending = "finished" | "asked" | "stopped" | "failed" | "lost";

export type Evidence = {
  claim: string,
  method: string,
  observed: string,
  commit: string,
  /**
   * False if it is for an older commit, or for a result that was sent back, reopened or
   * overtaken.
   */
  current: boolean,
};

/** What a worker or the Lead reported about its tools, its skills or Orchard itself. */
export type Feedback = {
  id: string,
  expected: string,
  observed: string,
  /** What it cost. */
  impact: string,
  account: string,
  at: string,
  reproduction?: string,
  hypothesis?: string,
  /** Where it came from. Absent if the Lead said it. */
  taskId?: string,
  taskTitle?: string,
  phaseId?: string,
  phaseName?: string,
};

export type FileChange = {
  path: string,
  added: number,
  removed: number,
  /** Unified diff. Absent when the file is binary or too large. */
  patch?: string,
};

export type HelpKind = "clarification" | "decision" | "permission" | "dependency" | "environment" | "failure";

export type HelpOption = {
  responseId: string,
  label: string,
  consequence: string,
};

/** Everything a question needs as plain text, so a terminal can show the same. */
export type HelpRequest = {
  id: string,
  taskId: string,
  phaseId: string,
  kind: HelpKind,
  state: HelpState,
  /** Who is expected to answer now. The owner can take it over from the Lead. */
  with: With,
  /**
   * Goes up when anything about the question changes: its wording, its recommendation or who
   * it is with. Send it back with every action on the question.
   */
  version: number,
  /** Counts from 1, which is the worker's own. */
  wordings: number,
  goal: string,
  situation: string,
  ask: string,
  blocking: boolean,
  safeDefault: string,
  attempts: Array<string>,
  options: Array<HelpOption>,
  /** The design approval this question is about. Older than the current one means outdated. */
  publication: number,
  revision: number,
  account: string,
  askedAt: string,
  /** The Lead's words when it passed the question up. */
  leadNote?: string,
  /**
   * Orchard's own reason why the owner has the question and not the Lead. Nobody else said
   * it.
   */
  ownerBecause?: string,
  /** What a permission question asks for. The Lead can never answer one that has this. */
  requestedScope?: string,
  /**
   * The worker's own words, if the Lead put others in their place. Without it all words are
   * the worker's.
   */
  original?: Original,
  recommendation?: string,
  /** An interpretation is the Lead's. It settles a routine question and decides nothing. */
  answer?: Answered,
  /** The Lead's interpretation that the owner replaced. */
  corrected?: Corrected,
  /** Why it closed without an answer. */
  closedBecause?: string,
};

export type HelpState = "open" | "answered" | "closed";

export type Inbox = {
  items: Array<InboxItem>,
};

export type InboxItem = {
  id: string,
  section: Section,
  kind: InboxKind,
  title: string,
  detail: string,
  taskId: string,
  project: string,
  at: string,
  phaseId?: string,
  requestId?: string,
};

export type InboxKind = "question" | "result" | "stopped" | "continue" | "approve_design" | "start" | "working" | "waiting" | "lead_answered" | "done" | "branch";

/** Questions go to the project's Lead first. It cannot decide a design or give permission. */
export type Lead = {
  accountId: string,
  /** A worker's question may start it. Always false on a Claude plan. */
  startsItself: boolean,
  status: LeadStatus,
  /** Questions it may still take before the owner acts on the project. */
  left: number,
  /** Asking it needs the owner to say they looked at what its last run did. */
  needsReview: boolean,
  /** Questions it has not settled yet. Its next run gets them. */
  waiting: Array<Message>,
  run?: Run,
  /** Why a question would skip the Lead now, in plain words. */
  detail?: string,
};

export type LeadShown = {
  accountId: string,
  startsItself: boolean,
};

export type LeadStatus = "idle" | "working" | "stopped";

export type LogKind = "said" | "ran" | "edited" | "orchard" | "problem";

export type LogLine = {
  n: number,
  at: string,
  kind: LogKind,
  text: string,
};

export type Message = {
  id: string,
  /**
   * A decision is the owner's. An interpretation is the Lead's and never overrides the
   * design.
   */
  kind: MessageKind,
  text: string,
  at: string,
};

export type MessageKind = "decision" | "interpretation" | "note" | "check" | "design" | "question";

export type NewProject = {
  requestId: string,
  name: string,
  repo: string,
  /**
   * `Repository.git` as it was on screen. Refused as outdated if the folder leads elsewhere
   * now.
   */
  git: string,
  base: string,
  checks: Array<CheckCommand>,
};

export type NewRevision = {
  requestId: string,
  text: string,
  /** The revision on screen when editing started. */
  after: number,
};

export type NewTask = {
  requestId: string,
  title: string,
  outcome: string,
  workflow: string,
  /** `Workflow.fingerprint` as it was on screen. */
  fingerprint: string,
  design: string,
};

/** Goes to who is shown. Refused if someone else would get the owner's words now. */
export type Note = {
  requestId: string,
  text: string,
  publication: number,
  /** The phase's newest worker, or 0, and whether it was at work. */
  generation: number,
  working: boolean,
  outdates?: string,
};

export type OlderChecks = {
  taskId: string,
  title: string,
  /** These count for the task, and not `Project.checks`. */
  checks: Array<CheckCommand>,
};

export type Original = {
  goal: string,
  situation: string,
  ask: string,
  safeDefault: string,
  attempts: Array<string>,
  options: Array<HelpOption>,
  recommendation?: string,
};

export type Pack = {
  name: string,
  version: string,
  description: string,
  skills: Array<Skill>,
  workflows: Array<Workflow>,
};

export type Phase = {
  id: string,
  taskId: string,
  name: string,
  /** What this phase must do, from the workflow. */
  purpose: string,
  /** What must be shown before it counts as finished, from the workflow. */
  proof: string,
  /** True for a phase that reports findings and must not change files. */
  readOnly: boolean,
  status: PhaseStatus,
  /** The project's base branch has newer commits than `baseCommit`. */
  baseMoved: boolean,
  /** Continue needs the owner to say they looked at what the last worker did. */
  needsReview: boolean,
  /** Earlier runs, newest first. */
  history: Array<Run>,
  /** Required checks on the current save. A check with no result yet has none. */
  checks: Array<Check>,
  evidence: Array<Evidence>,
  /**
   * The accepted results of earlier phases that its next worker is told about, as its
   * workflow says.
   */
  earlier: Array<string>,
  /** Messages the next or current worker has not handled yet. */
  waiting: Array<Message>,
  blockedBy?: string,
  /** The branch that Orchard adds this phase's accepted work to the owner's repository as. */
  branch?: string,
  /** The exact commit the work started from or would start from. */
  baseCommit?: string,
  run?: Run,
  save?: Save,
  result?: PhaseResult,
  /**
   * Whether the owner's repository has `branch` with the accepted result. Absent before one
   * is.
   */
  delivery?: Delivery,
  /** Set while a new worker cannot start, in plain words. */
  handoffBlocked?: string,
};

export type PhaseLine = {
  id: string,
  name: string,
  status: PhaseStatus,
};

export type PhaseResult = {
  id: string,
  commit: string,
  /** The approval it was made for. It can be accepted only while that is the current one. */
  publication: number,
  revision: number,
  summary: string,
  gaps: Array<string>,
  at: string,
  decision?: Decided,
};

/**
 * Shown in the Inbox and beside every phase. Worked out by the Host from facts.
 * - `blocked`: its design is not approved, or an earlier phase is not done. See `blockedBy`.
 * - `ready`: can be started.
 * - `asks`: an open question. See `Task.requests`.
 * - `stopped`: the worker ended without a result or a question.
 * - `continue`: an answer, a note or a new design waits for the next worker.
 * - `result`: a result waits for the owner.
 */
export type PhaseStatus = "blocked" | "ready" | "working" | "asks" | "stopped" | "continue" | "result" | "done";

/** `outdated` means that what was on screen is no longer current. */
export type Problem = "signed_out" | "forbidden" | "not_found" | "invalid" | "outdated" | "blocked" | "failed";

export type Project = {
  id: string,
  name: string,
  /** Absolute path of a local git repository. */
  repo: string,
  /**
   * The repository that folder belonged to when the owner connected it. Orchard uses no
   * other one, even if the folder leads to another one later.
   */
  git: string,
  /** Branch that new work starts from. */
  base: string,
  checks: Array<CheckCommand>,
  openTasks: number,
  /** Absent means every question goes to the owner. */
  lead?: Lead,
  /**
   * Tasks under way that keep the checks from when their design was approved, because the
   * project's changed since. Absent if there are none.
   */
  olderChecks?: Array<OlderChecks>,
};

export type Publication = {
  number: number,
  revision: number,
  by: string,
  at: string,
};

/** Any refusal. Nothing changed. Show `message`, then load the state again. */
export type Refusal = {
  error: Problem,
  message: string,
};

/** Lets the project's present checks count for a task that keeps older ones. */
export type RenewChecks = {
  requestId: string,
  /** `Project.checks` as on screen. */
  checks: Array<CheckCommand>,
  /** `OlderChecks.checks` as on screen. */
  was: Array<CheckCommand>,
};

export type Reopen = {
  requestId: string,
  /** The accepted result being reopened. */
  resultId: string,
  /** The approval on screen, for which the next worker redoes the phase. */
  publication: number,
  /** Accepted results of later phases that this undoes, as shown. */
  undoes: Array<string>,
  /** Open questions and newest saves of later phases that this discards, as shown. */
  closes: Array<SeenRequest>,
  saves: Array<SeenSave>,
  note: string,
};

/** Where a folder's branches really are. A `.git` file or link can name any repository. */
export type Repository = {
  /** Absolute real path. */
  git: string,
  /** If not, the owner has to confirm `git` before the folder is connected. */
  inside: boolean,
};

export type ResultDecision = {
  requestId: string,
  resultId: string,
  commit: string,
  publication: number,
  /** Every required check and its state as shown. "outdated" if any of them differs now. */
  checks: Array<SeenCheck>,
  /** Needed to accept while a check failed, is missing or is still running. */
  despiteChecks?: boolean,
  decision: Verdict,
  note?: string,
};

export type ResultVerdict = "accepted" | "sent_back";

export type RevisionLine = {
  number: number,
  author: string,
  at: string,
};

export type Run = {
  /** Goes up with every worker of the phase. Send it back with Start, Continue and Stop. */
  generation: number,
  accountId: string,
  startedAt: string,
  /** The design approval it worked from, and the revision that approved. */
  publication: number,
  revision: number,
  endedAt?: string,
  ending?: Ending,
  /** One line, such as "Usage limit reached until 23:08". */
  detail?: string,
  /** Edits it left after its last save, kept apart. Read them with `changes?of=<ref>`. */
  setAside?: SetAside,
  /** A folder on this computer with everything it left, because no save could take all of it. */
  kept?: string,
};

export type RunChecks = {
  requestId: string,
  /** The newest save, and what every required check said about it. */
  commit: string,
  checks: Array<SeenCheck>,
};

export type Save = {
  number: number,
  commit: string,
  note: string,
  at: string,
};

export type Section = "needs_you" | "working" | "waiting" | "settled";

/** A check of the project as it was on screen. One that did not run yet waits, with attempt 0. */
export type SeenCheck = {
  name: string,
  state: CheckState,
  attempt: number,
};

/** A question exactly as it was on screen. */
export type SeenRequest = {
  id: string,
  version: number,
};

/** A phase's newest save as it was on screen. */
export type SeenSave = {
  phaseId: string,
  number: number,
};

/** A worker exactly as it was on screen. */
export type SeenWorker = {
  phaseId: string,
  generation: number,
};

export type Session = {
  signedIn: boolean,
  owner?: string,
  /** Send as `X-Orchard-CSRF` with every change. */
  csrf?: string,
  /** Only stand-ins work here, and everything is gone when Orchard stops. */
  demo?: boolean,
};

export type SetAside = {
  ref: string,
  files: number,
};

export type SetBudget = {
  requestId: string,
  budget: BudgetChoice,
  /** The setting on screen before the change. */
  was: Budget,
};

export type SetLead = {
  requestId: string,
  /** Absent turns the Lead off. */
  accountId?: string,
  startsItself: boolean,
  /** The setting on screen before the change, or absent if there was no Lead. */
  was?: LeadShown,
  /** The generation of the Lead's run if one was going on. */
  working?: number,
};

export type SettingsShown = {
  name: string,
  base: string,
  checks: Array<CheckCommand>,
};

/** Not a tap, so it has no `requestId`. */
export type SignIn = {
  code: string,
};

export type Skill = {
  name: string,
  description: string,
};

export type Start = {
  requestId: string,
  accountId: string,
  publication: number,
  /** The newest generation on screen, or 0. */
  generation: number,
  /** The commit it would start from, as shown. */
  baseCommit: string,
  /** What the next worker gets, as shown. */
  earlier: Array<string>,
  waiting: Array<string>,
};

export type Starts = "ask" | "balanced";

export type Stop = {
  requestId: string,
  generation: number,
};

/** Stops this one check. The project's others go on. The owner can run it again later. */
export type StopCheck = {
  requestId: string,
  /** The save it runs on. */
  commit: string,
  name: string,
  attempt: number,
};

export type StopTrial = {
  requestId: string,
  trialId: string,
};

export type Take = {
  requestId: string,
  version: number,
};

export type Task = {
  outcome: string,
  design: Design,
  phaseDetails: Array<Phase>,
  requests: Array<HelpRequest>,
  id: string,
  projectId: string,
  title: string,
  workflow: string,
  updatedAt: string,
  phases: Array<PhaseLine>,
};

export type TaskSummary = {
  id: string,
  projectId: string,
  title: string,
  workflow: string,
  updatedAt: string,
  phases: Array<PhaseLine>,
};

/** A command that the owner tried before making it a check. Orchard forgets it when it stops. */
export type Trial = {
  id: string,
  check: CheckCommand,
  /** The branch it ran on, and below its newest commit once that is known. */
  base: string,
  state: CheckState,
  commit?: string,
  output?: string,
};

/** Not a change, so a repeat after a restart of Orchard runs it again. */
export type TryCheck = {
  requestId: string,
  check: CheckCommand,
  /** The branch to try it on, which can be one that is not saved yet. */
  base: string,
  /** The newest trial on screen. Absent if there is none. */
  newest?: string,
};

export type UsageLimit = {
  /** When it probably resets. */
  until: string,
  /** The tool named no time, so this is an hour after the run that hit it. */
  guessed: boolean,
};

export type Verdict = "accept" | "send_back";

export type With = "lead" | "owner";

export type Workflow = {
  id: string,
  name: string,
  version: string,
  description: string,
  /** Names exactly these phases and skills. Another one means that the pack was edited. */
  fingerprint: string,
  /** Markdown a new design starts from. */
  designTemplate: string,
  phases: Array<WorkflowPhase>,
};

export type WorkflowPhase = {
  name: string,
  purpose: string,
  proof: string,
  readOnly: boolean,
  skills: Array<string>,
};
