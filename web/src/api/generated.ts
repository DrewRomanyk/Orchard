// Written from crates/host/src/types.rs. Do not edit it here. The top of crates/host/src/types/page.rs
// says how to write it again.

/** What the Host refuses is longer than this, by `length`. Say it before the tap. */
export const LONGEST_TITLE = 200;
export const LONGEST_DESIGN = 100000;
export const LONGEST_MESSAGE = 4000;

/** A Lead gets no more characters of all threads together. The oldest messages are missing then. */
export const LONGEST_FOR_LEAD = 60000;

/** An agent that wants to end too early gets an answer that begins like this, and goes on. */
export const NOT_READ = "A message came for you that you have not read.";
export const NOT_ANSWERED = "The owner wrote to you and waits for an answer.";

export const RUNS_EVERYWHERE = "It runs everywhere";

/** What a message to a Lead is about. */
export type About = {
  kind: AboutKind,
  taskId: string,
  /** Of the question, the result or the artifact. Absent for the task itself. */
  id?: string,
  /**
   * The words on screen. The Lead gets the same ones. If they are other ones now, the tap is
   * outdated.
   */
  says: string,
};

/** What the owner had before them when they wrote to a Lead. */
export type AboutKind = "task" | "question" | "result" | "artifact";

/** The owner lets agents design from a brief. It approves nothing. */
export type AcceptBrief = {
  limits?: string,
  requestId: string,
  /** `Designing.brief.number` on screen. */
  revision: number,
  /** What the owner wrote in its place. It is saved with this tap, and the agents get it. */
  text?: string,
  /** The newest revision on screen. */
  newest: number,
  /** `Designing.accepted.number` on screen, or 0. */
  accepted: number,
  /** `Task.plan.version` on screen. */
  plan: number,
  /** Every open question. */
  closes: Array<SeenRequest>,
  /** The workers this stops, and `Designing.undoes`. */
  stops: Array<SeenWorker>,
  undoes: Array<string>,
  /** With the same tap: these steps start by themselves. Only steps that design. */
  startsItself?: ByItself,
};

/** Who accepts the result of one phase. */
export type AcceptBy = {
  phase: string,
  who: AcceptWho,
  /**
   * What has to hold for exactly the commit of the result before the Lead can accept it. Always
   * empty for the owner.
   */
  needs: Array<AcceptNeed>,
};

export type AcceptNeed = "checks_passed" | "independent_review";

/** All tasks of the list on screen but those that the owner leaves out, or nothing. */
export type AcceptProposal = {
  limits?: Array<string>,
  requestId: string,
  proposal: number,
  /**
   * The `ProposalLine.key` of each line that becomes no task. Refused if another line waits for one,
   * or if none is left. Absent if the owner takes all of them.
   */
  leaves?: Array<string>,
  /** Both from `Proposal`. If one is another one now, the tap is outdated. */
  base: string,
  flags: Array<AwaitedFlag>,
  /** `Project.startsFrom` on screen. */
  startsFrom: string,
  /**
   * Each line that starts by itself as soon as nothing is in its way. The others ask the owner
   * first.
   */
  starts: Array<LineStart>,
  /**
   * Present if one of them starts with the usual agent of the project, which neither the Lead
   * nor the owner named. If the project has another one now, the tap is outdated.
   */
  usual?: UsualAgent,
  /**
   * `Paused.number` on screen, with `starts`. What starts then waits until the project goes on.
   * Absent if the project is not paused. If that is different now, the tap is outdated.
   */
  pause?: number,
  /** As in `ByItself`, for each task of `starts`. Absent without one. */
  tries?: number,
  /** Only the tasks and steps named at the tick, in list and workflow order. */
  checksAccept?: Array<CheckedStep>,
  requestChecks?: boolean,
  /**
   * With the same tap: Orchard may open the work of each task as a draft whose design this
   * approves.
   */
  drafts?: YesToDrafts,
  /** Each line whose design this approves and that has `optional`. */
  optional?: Array<LineOptional>,
};

export type AcceptSetting = {
  number: number,
  /** Its ID. */
  workflow: string,
  phases: Array<AcceptBy>,
  at: string,
  since: SinceSet,
  /** What differs if `since` is `changed`. */
  changes: Array<WorkflowChange>,
  /** The account that the Lead has to work on. Absent if it accepts nothing. */
  leadAccountId?: string,
  /**
   * Since then it counts for nothing: the owner took it back, gave the project another Lead
   * or none, or the Lead's account is gone or has other settings, or they took back their yes to it.
   */
  endedAt?: string,
  /**
   * `Workflow.fingerprint` of the text that `changes` leads to. A tap that gives the same
   * again sends it. Absent if the workflow is gone.
   */
  fingerprint?: string,
};

/** `lead_when_sure` is the Lead, and the owner as soon as something speaks against it. */
export type AcceptWho = "owner" | "lead_when_sure";

/** The follow-up action and its conditions, without display text or current readings. */
export type AcceptanceAction = {
  action: string,
  shown: string,
  conditions: Array<Condition>,
};

/** The target and timing are part of the decision. Progress towards it changes only the sentence. */
export type AcceptanceEffect = {
  fact: AcceptanceFact,
  says: string,
  /** A condition has no field title. These are the owner's rules in full. */
  rules?: Array<string>,
};

/** What the tap rests on. Progress words (for example which checks have passed) can change. */
export type AcceptanceFact = {
  kind: AcceptanceKind,
  target: string,
  later: boolean,
  then: Array<AcceptanceAction>,
};

export type AcceptanceKind = "action" | "start" | "finish" | "exposure" | "open" | "draft" | "add" | "merge" | "queued" | "auto_merge" | "uncertain" | "merged" | "send" | "send_draft";

export type AccessResult = {
  skipped: Array<string>,
};

export type Account = {
  id: string,
  name: string,
  kind: AccountKind,
  /**
   * False with `why` when the tool is missing, signed out or at its usage limit. The
   * Host still takes a start at a limit if the owner taps it. Nothing starts by itself then.
   */
  available: boolean,
  /** Access and billing details for the account settings. */
  reach: string,
  pays: string,
  /**
   * The page takes who pays from this and never from something that is missing. `pays` has the details, and is
   * empty where the Host does not have them.
   */
  billed: Billed,
  /** Amounts come later. The owner can only choose "not_set" or "no_limit" in the MVP. */
  budget: Budget,
  /**
   * "ask" means that only what the owner approved beforehand starts by itself on this account.
   * No Lead does. The owner can change it only if `by_use` is there.
   */
  starts: Starts,
  cannot: Cannot,
  /** What goes beyond the usual restrictions, to show before starting work. */
  extraAccess?: string,
  /** Only a tap on Start or Continue can try this account despite the command warning. */
  commandWarning?: string,
  why?: string,
  /** True while the tool has not said anything definite yet. Until then nothing is known about it. */
  asking?: boolean,
  /**
   * Present if the tool was slow or failed when Orchard asked it again. `available` is then
   * from an older answer, and a start asks the tool once more.
   */
  kept?: KeptAnswer,
  /** Present if only its usage limit is in the way, so the owner may try anyway. */
  limit?: UsageLimit,
  /** Work held by this account's limits, including holds on individual models. */
  waitingAtLimit?: Array<LimitWait>,
  /** A stand-in can supply the same readings as a tool. */
  reportsLimits?: boolean,
  /** Absent for one that this Orchard was started without. */
  atLimit?: LimitChoice,
  /** Absent as `at_limit` is. */
  keeps?: KeepsRest,
  /**
   * The plugin that started its agents. Nothing starts on it any more, and only earlier work names
   * it. `kind` is then that of the plan that paid, and not the tool that worked.
   */
  plugin?: string,
  /**
   * True if asking the tool again cannot help before Orchard was started again. `why` says
   * what to do.
   */
  needsRestart?: boolean,
  /** Only on an account that is paid by use. `SetStarts` sends it back. */
  byUse?: PaidByUse,
  /**
   * A mark of who is signed in, if the tool says so. It is another one for another person. The page
   * sends it back with every tap that starts something, now or later. It never shows it.
   */
  signedIn?: string,
  /**
   * Present if the tool does not say who is signed in. The owner has to read it before
   * anything starts on it, by a tap or by itself.
   */
  runsAs?: string,
};

export type AccountKind = "stand_in" | "codex" | "antigravity" | "claude";

/** The owner's yes, from Orchard's own question and never from a panel. It is for exactly this. */
export type ActOnArtifact = {
  requestId: string,
  action: string,
  input: Array<InputValue>,
  /** `ArtifactSummary.version` on screen. */
  version: string,
  /** `ArtifactSummary.reading` on screen. If the same action was done since, this one is refused. */
  reading: number,
  /** `KindAction.shown` on screen, so it is a yes to exactly these words and files. */
  shown: string,
  /** The proposal that it answers, with the state `asks`. The input can be another one. */
  proposal?: string,
  /** An unsure one that is tried again, or a request without an answer. The question has to name the risk of doing it twice. */
  againOf?: string,
  /** `AfterDraft.by_itself` as on screen, for the action with `KindAction.onlyYou`. */
  byItself?: Array<ActsThen>,
  /** The unsuccessful action whose text was brought back for a new attempt. */
  retryOf?: string,
};

/** Who wanted an action. `kind` is a proposal of the kind in a moment, such as an accepted result. */
export type ActionBy = "owner" | "agent" | "lead" | "kind" | "rule";

export type ActionComparison = {
  rows: Array<ActionRow>,
  shown?: string,
  changed?: string,
};

export type ActionRow = {
  step: string,
  action: string,
  title: string,
  workflow: string,
  task: string,
  source?: string,
};

export type ActionRule = {
  kindId: string,
  action: string,
  title: string,
  who: WhoMay,
  /** Those of `KindAction.always` are among them. `SetRule` can send them back or leave them out. */
  conditions: Array<Condition>,
  input: Array<InputLimit>,
  /** The whole rule in words of Orchard's. Each action that it allows keeps them. */
  says: string,
  by: string,
  at: string,
  /** Goes up with each change in the project. `SetRule` sends it back. */
  number: number,
  /**
   * An exception for this task or this artifact. The one for an artifact counts first, then the
   * one for a task, then the one for the project.
   */
  taskId?: string,
  artifactId?: string,
  /** It acts again on what its own action made, but not before so many hours are over. */
  everyHours?: number,
  /** The one of `KindAction.choices` that the owner took. */
  when?: string,
  again?: Again,
  /**
   * Why it does nothing now, such as that the files of its kind changed. Saving it again is the
   * yes that it needs.
   */
  rests?: string,
  saveAgain?: boolean,
  kept?: KeptForPerson,
};

/**
 * - `asks`: the owner has to answer.
 * - `declined`: the owner said no.
 * - `outdated`: it was not answered in time. `why` says what changed.
 * - `running`: the kind's program was asked. Nobody can take that back.
 * - `did`, `refused`: what the program said.
 * - `asked`: the program did its part, and what was asked for comes later or not at all.
 * - `unsure`: nobody knows whether it happened. The owner has to settle it.
 * - `did_not`: it was unsure, and there is proof that it did not happen.
 */
export type ActionState = "asks" | "declined" | "outdated" | "running" | "asked" | "did" | "refused" | "unsure" | "did_not";

/** What a rule of the owner lets happen without asking them. */
export type ActsThen = {
  action: string,
  title: string,
  /** Stands for exactly what it does there, so a yes is one to that. */
  shown: string,
  /** A personal setting still requires a tap for this action. */
  asks?: boolean,
  /** The rule may act, but a merge still needs the owner. */
  asksToMerge?: boolean,
  /** An unconfirmed link asks now. The approval still allows the rule to act once that link ends. */
  waitsForLink?: boolean,
  /** The Lead or the worker, if one of them may do it. Absent if it happens by itself. */
  who?: WhoMay,
  /** What this rule can do here with the current permissions. */
  decision?: string,
  taskId?: string,
  permission?: string,
};

/** Adds one accepted result to the owner's repository. */
export type AddBranch = {
  requestId: string,
  resultId: string,
  /** The name on the button: `branch` or `otherName` of the `Delivery` on screen. */
  branch: string,
};

/** What each possible tap on the final result means now. No right is granted here. */
export type AfterAcceptance = {
  accept: Array<AcceptanceEffect>,
  onlyAccept: Array<AcceptanceEffect>,
  send: Array<AcceptanceEffect>,
  sendDraft: Array<AcceptanceEffect>,
  nothing: string,
  /** This exact work is in a draft or on its way there already. */
  hasWork: boolean,
  /** The result that finishes this change by accepting it or leaving the remaining steps out. */
  endsWith?: string,
};

export type AfterDraft = {
  /** It is one now. The action with `KindAction.onlyYou` is the yes. Otherwise `YesAfterDraft` is. */
  still: boolean,
  /** How often it was made a draft again, as far as Orchard knows. */
  again: number,
  /**
   * What the owner's rules let happen after that yes, for every task that it belongs to. With what
   * the Lead and the worker may do then.
   */
  byItself: Array<ActsThen>,
  /** The last yes was given before Orchard kept the terms. */
  beforeUpdate?: boolean,
};

/** The newest run of a phase ended at a limit for which the owner had chosen what follows. */
export type AfterLimit = {
  /** Of that run. `AskAtLimit` sends it back. */
  generation: number,
  next: NextAtLimit,
  step: LimitStep,
  /** Where it goes on. */
  accountId: string,
  /** Nobody said when a limit resets that it waits for, so `at` is only the earliest moment. */
  guessed: boolean,
  /** What the next run asks for. Absent if that is nothing. */
  asks?: Asks,
  /** Not before this moment, only for `goes_on`. Absent if it waits for no time. */
  at?: string,
  /** Only for `asks`, a sentence. For `taps` it is there if a setting in `Task.kept` is the reason. */
  says?: string,
  /** As in `StartsItself`. */
  stuck?: string,
};

/** How often a rule asks once more after a failure. */
export type Again = {
  /** 1 to 10, for one version together. */
  tries: number,
  /** 1 to 1440, before the second one. Each later pause is three times as long. */
  minutes: number,
};

/** An account, and what the owner asks its tool for. */
export type Agent = {
  accountId: string,
  asks?: Asks,
};

/**
 * - `call`: a tool of an MCP server, also Orchard's own.
 * - `helper`: another agent that this one started.
 * - `thought`: what it wrote down for itself.
 * - `other`: Orchard does not know this tool. `given` and `got` are all there is.
 */
export type AgentDoes = "command" | "read" | "edit" | "search" | "call" | "plan" | "helper" | "thought" | "other";

/** Without `was` and `now` the tool only named the file. */
export type AgentEdit = {
  path: string,
  was?: string,
  now?: string,
};

/**
 * What an agent's tool did, in the same words for every tool. Several lines of a run can be about
 * one step. The last one says how it stands, and what it leaves out holds as an earlier one said
 * it.
 */
export type AgentStep = {
  id: string,
  does: AgentDoes,
  state: AgentStepState,
  /** The step of the helper that did it. */
  within?: string,
  /** The agent goes on meanwhile. */
  background?: boolean,
  /** What a command ended with. */
  code?: number,
  /** All that the tool was given, as it came. */
  given?: string,
  /** All that came back, as it came. */
  got?: string,
  edits?: Array<AgentEdit>,
  plan?: Array<AgentTodo>,
  /** Some of it was too much to keep. */
  cut?: boolean,
  /** Some of it is too long for a list. The line's own address has it. */
  more?: boolean,
};

export type AgentStepState = "running" | "done" | "failed";

/** Without a `state` it has not begun. */
export type AgentTodo = {
  text: string,
  state?: AgentStepState,
};

export type AgreeToKind = {
  requestId: string,
  /** `Kind.shown` on screen, so it is a yes to exactly those files. It can be the one of `newer`. */
  shown: string,
  /** `KindOverride.number` beside them. The yes is for both. */
  override?: number,
};

export type AllowEarlier = {
  requestId: string,
  links: Array<EarlierLink>,
};

export type AllowReader = {
  requestId: string,
  /** The owner's own words for it. One line of at most 100 characters. */
  name: string,
};

/** What allowing an account without a limit would let start now. Empty if its budget holds nothing. */
export type Allowing = {
  /** Approved before to start by itself. */
  starts: Array<StartsThen>,
  /**
   * Without an approval, because the news came that its agent waited for, and work may start by
   * itself on this account.
   */
  goesOn: Array<GoesOnThen>,
  /** Whether an agent there whose news comes only after that tap goes on by itself too. */
  later: boolean,
};

/**
 * Orchard opens a draft of the work by itself, and puts later work of the task onto it. It ends with
 * another version of the design, with a pause, and with a no.
 */
export type AllowsDrafts = {
  /** Send it back to end it. */
  number: number,
  /** What the owner said yes to. */
  says: string,
  by: string,
  at: string,
  reviews?: HandleReviews,
};

/** From here on this always needs a person there, whatever a rule, a Lead or an approval says. */
export type AlwaysNeedsPerson = {
  requestId: string,
  action: KeptAction,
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
  /**
   * With the same tap: the phase goes on once, as soon as it can. Absent only records the
   * answer. Refused if a question of the phase would still be open after it.
   */
  continues?: Continues,
  /** The answers to other questions of the same run. All are recorded, or none. */
  more?: Array<MoreAnswer>,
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
  reviews?: HandleReviews,
  limits?: string,
  requestId: string,
  access?: Array<LinkChoice>,
  effects?: Array<AcceptanceFact>,
  revision: number,
  /**
   * The newest revision on screen. Approving an older one is possible, but never by
   * accident.
   */
  newest: number,
  /** The publication number on screen, or 0. */
  publication: number,
  /** `Designing.accepted.number` on screen. Absent where nobody designs. */
  accepted?: number,
  /** `Task.plan.version` on screen. The flag and the waits are approved with the design. */
  plan: number,
  closes: Array<SeenRequest>,
  /** The workers this stops, and the undecided results it makes outdated. */
  stops: Array<SeenWorker>,
  outdates: Array<string>,
  /** `Task.leftOut.id`, which this ends. */
  leftOut?: string,
  /**
   * `review.resultId` of this version in `Task.designing`, or of the newest one before it that has one for
   * the same `accepted`. Then this one changed since, and the owner approves it all the same.
   */
  review?: string,
  /**
   * The owner wants no review. Only with `Designing.needsReview` on screen, and without this it is
   * refused then.
   */
  withoutReview?: boolean,
  /** With the same tap: these phases start by themselves from now on. */
  startsItself?: ByItself,
  /** One for each of `Task.optional`. The approval holds for exactly these. */
  optional?: Array<ChosenOptional>,
  /**
   * Each flag of the design, in that order. With it Orchard moves these flags from now on.
   * Absent approves the design without that. If this version counts already, it has to be absent: what the
   * owner agreed to for its flags stays.
   */
  rollouts?: Array<ReadPlan>,
  /** With the same tap: Orchard may open the work of this task as a draft. */
  drafts?: YesToDrafts,
  /**
   * `Task.namesChanges` as it was on screen, or what the owner went on without in a task that has
   * several changes.
   */
  changes?: ReadChanges,
  behind?: string,
};

export type ApprovalCopy = {
  title: string,
  steps: Array<string>,
};

/**
 * What a design approval can start with these switches. Each count is indexed
 * by the number of retries. A new change borrows the IDs of its templates.
 */
export type ApprovalPlan = {
  available: Array<string>,
  open: Array<string>,
  copies: Array<ApprovalCopy>,
  runs: Array<number>,
  reviewers: number,
  reviewRuns: Array<number>,
  changes: number,
  /** Removed changes that this approval brings back with no more steps. */
  returning?: Array<string>,
  effects?: Array<AcceptanceEffect>,
  busy?: boolean,
};

export type ArchiveBlocked = {
  halfSent: Array<UnfinishedRequest>,
  flags: Array<WatchedFlag>,
};

/**
 * Archives the project, with all of `Archiving` as it was on screen. Its workers
 * stop, and it is paused when it comes back.
 */
export type ArchiveProject = {
  requestId: string,
  newest: number,
  stops: Array<SeenWorker>,
  openTasks: number,
  pullRequests: Array<SeenPullRequest>,
  waitedForBy: Array<string>,
};

/** It is in no list any more, and nothing of it was deleted. */
export type ArchivedProject = {
  id: string,
  name: string,
  identity: ProjectIdentity,
  /** See `Project.earlierKeys`. */
  earlierKeys: Array<string>,
  repo: string,
  base: string,
  openTasks: number,
  /** All of its tasks. Deleting the project takes them along. */
  tasks: number,
  /** Tasks with work Orchard could not confirm on a local branch. Deleting may lose it. */
  onlyHere: number,
  /** The pause that began with it. It goes on when the project is back. */
  pause: number,
  at: string,
  by: string,
};

/** What archiving the project would be about now. All of it goes back with the tap. */
export type Archiving = {
  /** The newest pause, also one that ended, or 0. */
  newest: number,
  /** Every worker in the project, the Lead last. The tap stops them. */
  running: Array<RunsNow>,
  openTasks: number,
  /** The pull requests that stay open where they are. */
  pullRequests: Array<OpenRequest>,
  /** The tasks of other projects that wait for one in this project. */
  waitedForBy: Array<TaskTitle>,
  /**
   * The tasks with a pull request that did not get to its end. The project cannot be archived
   * before the owner finishes or leaves each of them.
   */
  halfSent: Array<UnfinishedRequest>,
  /** All live rollouts that may still expose somebody to the flag. */
  flags: Array<WatchedFlag>,
};

export type Artifact = {
  /** The newest 200, the newest one first. */
  entries: Array<ArtifactEntry>,
  /** There are older entries that Orchard did not read. */
  more: boolean,
  /** The newest 100, the newest one first. */
  news: Array<ArtifactNews>,
  /** What can be done here. For this artifact it counts instead of `Kind.actions`. */
  can: Array<KindAction>,
  /** The newest 50 and any older decisions waiting for the owner, newest first. */
  actions: Array<ArtifactAction>,
  /** What counts on each linked task, for each action where the owner did not keep the choice. */
  rules: Array<RuleHere>,
  /** The fields of its kind with the owner's words for this place. */
  kindFields: Array<KindField>,
  /**
   * Whether it contains each change that a linked task merged, those of open tasks first. Empty if
   * its kind cannot tell, or if nothing was merged yet.
   */
  contains: Array<ChangeThere>,
  /** What the kind's own panel gets besides the rest, as JSON. */
  data: string,
  /** Its tasks that came back and for which a rule would do something now. */
  rulesRest: Array<RulesRest>,
  /** What always needs a person in one of its tasks. */
  kept: Array<KeptForPerson>,
  /** Only these whole values of `data` may open outside. The rest stays text. */
  dataLinks?: Array<string>,
  /** Absent if the kind has none, or if its files changed. */
  panel?: PanelAt,
  /**
   * Since when Orchard compares anew, because the files of its kind changed. What happened right
   * before is not in the news.
   */
  beganAgainAt?: string,
  /**
   * It was here before. What is different for the owner at `place` lets nobody act until they
   * confirm it with `ConfirmPlace`.
   */
  placeBefore?: string,
  /**
   * What the owner's rules let happen by itself once they confirm it, for every task that it
   * belongs to. Absent if that is nothing.
   */
  byItself?: Array<ActsThen>,
  /**
   * It is a draft, or was one and the owner did not say yes to what is there now. No rule acts
   * until then.
   */
  afterDraft?: AfterDraft,
  /** The change can be opened for review. This carries no permission. */
  mergeOffer?: MergeOffer,
  /** Absent if nothing here merges it, or if it is merged already. */
  hold?: MergeHold,
  id: string,
  kindId: string,
  /** The kind's own ID of it. */
  theirs: string,
  /** The title of its kind. */
  kind: string,
  title: string,
  state: ArtifactState,
  /**
   * The number of its last reading, which goes up when something in it is different, and when
   * an action was done here. 0 if there is none.
   */
  reading: number,
  fields: Array<ArtifactField>,
  /**
   * Its way from the beginning to the end, as its kind says it. Empty for a kind that names none,
   * and before the first reading.
   */
  steps: Array<ArtifactStep>,
  links: Array<ArtifactLink>,
  /** How many of its actions wait for the owner. */
  asks: number,
  /** How much of the news came since the owner had it open. */
  unseen: number,
  icon?: string,
  link?: string,
  /** Where it is, as its kind says it. */
  place?: string,
  version?: string,
  /** The account under which an action appears there. Say it in each question. */
  actsAs?: string,
  /** When Orchard could read it last. */
  readAt?: string,
  why?: string,
  /** Since when nobody can read it. */
  whySince?: string,
};

export type ArtifactAction = {
  id: string,
  artifactId: string,
  artifact: string,
  /** Its name in `Artifact.can`. */
  action: string,
  title: string,
  input: Array<InputValue>,
  /** What is different afterwards, with the inputs in it. */
  changes: string,
  protects: string,
  version: string,
  state: ActionState,
  by: ActionBy,
  at: string,
  seenByOthers: boolean,
  canBeUndone: boolean,
  actsAs?: string,
  risk?: string,
  taskId?: string,
  /** Why somebody proposed it, or why it is not to be answered any more. */
  why?: string,
  /** Who said yes or no. */
  decidedBy?: string,
  /** The words of the rule that allowed it. */
  rule?: string,
  decidedAt?: string,
  endedAt?: string,
  /** The program's words about how it ended. */
  says?: string,
  /** Another artifact that came of it. */
  made?: string,
  /** It is another try of this one, of which nobody knows whether it happened. */
  againOf?: string,
  /** A later attempt has taken over this question or settled it. */
  triedAgain?: boolean,
  /** Three starts ended before permission. Only a tap can retry this merge. */
  mergeStopped?: boolean,
  /** If it can only ask. `asked` never says that anything happened. */
  request?: AskedOutside,
  /** A draft with words that do the same as this other action, which the owner gave the same ones. */
  sameAs?: string,
};

/** What somebody wrote or did there. Never show it as words of Orchard. */
export type ArtifactEntry = {
  id: string,
  /** The title of its sort, such as "Comment". */
  sort: string,
  text: string,
  edited: boolean,
  /** An action through Orchard wrote it. */
  ours: boolean,
  by?: string,
  /** The account, as its source knows it. Only then the owner can choose this person. */
  byId?: string,
  at?: string,
  link?: string,
  /** It is about this version, which is not the present one. */
  olderVersion?: string,
  /** Where it stands in the artifact, such as `src/menu.ts:12`. */
  place?: string,
  /** The entry that it answers. It may be one that is not here. */
  replyTo?: string,
};

/** Its value is absent if nobody knows it now. */
export type ArtifactField = {
  name: string,
  title: string,
  type: FieldType,
  value?: string | number | boolean,
  /** What to show for the value, if the kind has its own words for it. */
  valueTitle?: string,
  tone?: Tone,
};

/** An artifact at one task. */
export type ArtifactLink = {
  id: string,
  taskId: string,
  /** What it is for the task, in the words of who linked it. */
  role: string,
  wants: Array<Wanted>,
  by: ActionBy,
  /** The owner linked it or confirmed it. Rules count only then. `ChangeLink` confirms it. */
  confirmed: boolean,
  /** Goes up with each change. `ChangeLink` and `Unlink` send it back. */
  number: number,
  /** Whether confirming or taking off this link changes a draft approval. */
  confirmEndsYes?: boolean,
  unlinkEndsYes?: boolean,
  /** The news goes only to this phase. */
  phaseId?: string,
  /**
   * What can happen by itself once the owner confirms it. Only at one artifact, and only if there
   * is any. `ChangeLink` sends it back.
   */
  byItself?: Array<ActsThen>,
  lead?: Array<ActsThen>,
  worker?: Array<ActsThen>,
  /** An action through Orchard made the artifact, and so it was linked. */
  madeBy?: MadeBy,
  access?: TaskAccess,
};

export type ArtifactNews = {
  /** Goes up. `HandleNews` sends it back. */
  id: number,
  /** Its name in `Kind.events`. `gone`, `gap` and those with a dot are Orchard's own. */
  event: string,
  /** The kind's words, such as "A check failed". */
  says: string,
  at: string,
  /** The reading that it came with. */
  reading: number,
  version?: string,
  /** The values of the field in the words of the kind, if it is about one. */
  was?: string | number | boolean,
  is?: string | number | boolean,
  /** As it was in that reading. */
  entry?: ArtifactEntry,
  /** The action through Orchard that it came of. Then nobody else did it, and it asks nothing. */
  actionId?: string,
  /** How something ended that an action had asked for. */
  request?: AskedNews,
};

/**
 * - `new`: nobody looked at it yet.
 * - `known`: the last look could read it.
 * - `unknown`: the last look could not. `why` says why, and the reading is an older one.
 * - `gone`: its source says that it is no more.
 */
export type ArtifactState = "new" | "known" | "unknown" | "gone";

export type ArtifactStep = {
  title: string,
  reached: boolean,
  /** The name of the field that says more about it. */
  shows?: string,
};

export type ArtifactSummary = {
  id: string,
  kindId: string,
  /** The kind's own ID of it. */
  theirs: string,
  /** The title of its kind. */
  kind: string,
  title: string,
  state: ArtifactState,
  /**
   * The number of its last reading, which goes up when something in it is different, and when
   * an action was done here. 0 if there is none.
   */
  reading: number,
  fields: Array<ArtifactField>,
  /**
   * Its way from the beginning to the end, as its kind says it. Empty for a kind that names none,
   * and before the first reading.
   */
  steps: Array<ArtifactStep>,
  links: Array<ArtifactLink>,
  /** How many of its actions wait for the owner. */
  asks: number,
  /** How much of the news came since the owner had it open. */
  unseen: number,
  icon?: string,
  link?: string,
  /** Where it is, as its kind says it. */
  place?: string,
  version?: string,
  /** The account under which an action appears there. Say it in each question. */
  actsAs?: string,
  /** When Orchard could read it last. */
  readAt?: string,
  why?: string,
  /** Since when nobody can read it. */
  whySince?: string,
};

/** The owner is asked after this run, whatever they chose for the limit of its account. */
export type AskAtLimit = {
  requestId: string,
  /** `AfterLimit.generation` on screen. */
  generation: number,
};

/** Nothing of this starts by itself any more. */
export type AskFirst = {
  requestId: string,
  /** `StartsItself.number` or `GoesOn.number` on screen. */
  number: number,
};

export type AskLead = {
  requestId: string,
  version: number,
  accountId: string,
  /** `Account.signedIn` on screen. Not compared if the Lead was at work, because nothing starts. */
  signedIn?: string,
  /** The Lead's newest generation on screen, or 0. */
  generation: number,
  /** That run was still going on, so the question goes to it and nothing starts. */
  working: boolean,
  waiting: Array<string>,
  /**
   * `Paused.number` on screen. Not compared if the Lead was at work. Absent if the project is
   * not paused.
   */
  pause?: number,
};

/** Changes nothing, so there is nothing to compare. */
export type AskTool = {
  requestId: string,
};

export type AskedNews = {
  actionId: string,
  title: string,
  state: AskedState,
  /** Other parts of it that failed. */
  also: Array<string>,
  /**
   * `real`, `flaky`, `unknown`, `last_try` or `waits`, which is for something else before the
   * next try.
   */
  why?: string,
  part?: string,
  outcome?: string,
  /** Words of others. */
  link?: string,
  /** The version that it was asked for, if another one was there at its end. */
  askedFor?: string,
};

export type AskedOnce = {
  actionId: string,
  at: string,
  state: AskedState,
  why?: AskedWhy,
  outcome?: string,
  link?: string,
};

export type AskedOutside = {
  state: AskedState,
  /** Other parts of it that failed. */
  also: Array<string>,
  /**
   * Everything that was asked for this version since the count began, the first one first and
   * this one last. Empty if there is a newer one.
   */
  tries: Array<AskedOnce>,
  why?: AskedWhy,
  part?: string,
  outcome?: string,
  /** Of its run. Words of others. */
  link?: string,
  since?: string,
  /** If nothing came of it by then, there was no answer. */
  until?: string,
  /** Orchard asks again by itself then, if everything else is right. */
  nextAt?: string,
  /** Why the retry has to wait instead of coming at a known time. */
  retryWaits?: string,
  stopped?: AskedStop,
  /** The version that was there when it happened, if that is another one. */
  happenedTo?: string,
};

/**
 * What came of an action that only asked for something.
 * - `sending`: its program did not say yet that it asked.
 * - `asked`: nobody answered yet. `running`: somebody is at work on it.
 * - `no_answer`: it took too long. That is no failure, and a later answer still counts.
 */
export type AskedState = "sending" | "asked" | "running" | "happened" | "failed" | "no_answer";

/**
 * Why Orchard does not ask again by itself: another version is there, another try would fail as
 * well, a condition of the rule does not hold, no rule let it happen, it was the last try, the
 * action, the place or the rule is another one, or the owner said how it went. `kind` is for the
 * action: other files of its kind, or something else that is different for the owner.
 */
export type AskedStop = "new_version" | "real" | "condition" | "no_rule" | "last_try" | "kind" | "place" | "rule" | "settled";

/**
 * Why it failed: `real` would fail again, `flaky` looks like a fault of the machines, `unknown`
 * says nobody, also for `no_answer`. The others are for that only: no run began, it never ended, or
 * it passed and the change is not there.
 */
export type AskedWhy = "real" | "flaky" | "unknown" | "silent" | "unended" | "passed";

/**
 * What the owner chose for a run, in the tool's own words. It takes its own default for what is
 * absent. This is what it was asked for, and not what answered.
 */
export type Asks = {
  model?: string,
  /** How hard it thinks. */
  effort?: string,
};

/** The flag of a task that exists and that a line of a Lead's list waits for. */
export type AwaitedFlag = {
  taskId: string,
  /** Absent if it has none any more. */
  flag?: string,
};

export type Became = {
  taskId: string,
  title: string,
};

/**
 * Once it is open, the task has it as an artifact of this kind, and whatever the owner chose for that
 * kind counts for it.
 */
export type Becomes = {
  kindId: string,
  title: string,
  /** The program of the kind opens it. Otherwise GitHub's program `gh` does, or it is open already. */
  opens: boolean,
  /** Stands for how that kind opens it there, so a yes is one to exactly that. Only with `opens`. */
  shown?: string,
  /** What a rule of the owner lets happen there without another tap. */
  byItself: Array<ActsThen>,
};

/**
 * The first words to the Lead of a project that had none on screen, or that the same tap makes.
 * It chooses the Lead, keeps the words and starts it, or does nothing of this.
 */
export type BeginWithLead = {
  requestId: string,
  /** Either this or `project`. */
  projectId?: string,
  project?: FreshProject,
  /** The rest as in `WriteToLead`. It can be left out only with a draft. */
  text?: string,
  thread?: UpTo,
  draft?: number,
  /** Not in a new project. */
  initiative?: string,
  /** One that the same tap makes. Not together with `initiative`. */
  newInitiative?: NewAim,
  /**
   * Leads the project from now on, and starts with this. No question of a worker starts it before
   * the owner allows that in the settings.
   */
  accountId: string,
  signedIn?: string,
  asks?: Asks,
  pause?: number,
};

/** The project that the tap made or gave a Lead. */
export type Begun = {
  projectId: string,
  /** The initiative that it made with the message. */
  initiativeId?: string,
};

export type Behind = {
  says: Array<string>,
  shown?: string,
};

/**
 * Who pays for a run, as far as the Host knows it now.
 * - `plan`: the owner's own plan at the maker of the tool, as the tool said last.
 * - `by_use`: each run costs money.
 * - `nobody`: a script, which asks no model.
 * - `unknown`: nothing says it, such as before the first answer, of a tool that is signed out, or of an
 * account that a plugin used to run.
 */
export type Billed = "plan" | "by_use" | "nobody" | "unknown";

export type BringBack = {
  requestId: string,
  access?: Array<LinkChoice>,
  /** `Task.leftOut.id` as on screen. */
  leftOut: string,
};

/** Orchard copies this folder. The same kind again is an update. */
export type BringKind = {
  requestId: string,
  /** The full path on the computer where Orchard runs. */
  folder: string,
};

export type BringProjectBack = {
  requestId: string,
  /** `ArchivedProject.pause` on screen. */
  pause: number,
};

export type Budget = "not_set" | "no_limit" | "left" | "spent";

/** The two amounts an owner can choose in the MVP. */
export type BudgetChoice = "not_set" | "no_limit";

/** A private folder that the owner attached when they started Orchard. */
export type Bundle = {
  /** Absolute real path. */
  folder: string,
  /** By name. `Pack` has the rest. */
  packs: Array<string>,
  /** Listed, but Orchard does nothing with them yet. Say so, or somebody waits for them. */
  later: Array<BundlePart>,
  name: string,
  version: string,
  description: string,
};

export type BundlePart = {
  part: PartKind,
  name: string,
  description: string,
};

export type Bundles = {
  /** These come first, because something is to be done about them. */
  refused: Array<Refused>,
  attached: Array<Bundle>,
};

export type ByChecks = {
  /** Changed tests, fixtures and snapshots recognized by name. */
  tests: Array<string>,
};

/**
 * The phases that start by themselves, and the account for that. One that had a worker goes on
 * from its save.
 */
export type ByItself = {
  choices?: Array<StepChoice>,
  agents?: Array<StepAgent>,
  accountId: string,
  /** Each with `Phase.run.generation` on screen, or 0. */
  phases: Array<SeenWorker>,
  /** `Account.signedIn` on screen. */
  signedIn?: string,
  /** `Task.startsBefore`, or 0 and false if it is absent. */
  before: StartsShown,
  /** Both as in `Start`. */
  pause?: number,
  pace?: number,
  asks?: Asks,
  /** It becomes `Project.agent`, unless there is one by then. */
  keep?: boolean,
  /** `Project.startsFrom` on screen. */
  startsFrom: string,
  /** `StartsItself.tries` that the owner chose, at most 3. Absent is 0. */
  tries?: number,
  /**
   * Orchard may accept a step by itself if every check passes on it, but never a review or the
   * last step. Absent is false, and then the owner accepts each one.
   */
  checksAccept?: boolean,
  /** The page said that the checks of the pull request count too. Absent is false. */
  requestChecks?: boolean,
  /** The exact commands beside the tap. Required when checks may accept. */
  checksShown?: Array<CheckCommand>,
};

export type CameFrom = {
  threadId: string,
  /** `Thread.begins`. */
  begins: string,
};

/**
 * Why the owner cannot do these with their words while an agent on this account works. The words can
 * always wait until it has finished what it does then, and the owner can always stop it.
 */
export type Cannot = {
  /**
   * The agent reads them at its next step and goes on with its work. Absent if a run can do that. Then
   * `Run.hears` says whether the one at work does.
   */
  steer?: string,
  /**
   * It ends what it does and goes on with them, in the same conversation. Absent if that can be
   * done, although the Host can still refuse it for one agent.
   */
  interrupt?: string,
};

/** `why` is Orchard's sentence, such as that both would wait for ever. */
export type CannotWait = {
  taskId: string,
  why: string,
};

/** Words of the agent that made the change. Nobody checked them. */
export type ChangeAnswer = {
  became: FindingBecame,
  why: string,
  /** What it handed in with this. */
  commit: string,
};

export type ChangeDecision = {
  line: string,
  head: string,
  effects: Array<string>,
  confirmation?: number,
  refused?: string,
};

export type ChangeDecisions = {
  rows: Array<ChangeDecision>,
  shown?: string,
};

/** What was sent of one change of a task, and what the owner said about its end. */
export type ChangeFacts = {
  /** The result that finished this change, including the last reviewer accepted. */
  acceptedResult?: string,
  pullRequest?: SentPullRequest,
  afterAcceptance?: AfterAcceptance,
  afterEnding?: AfterAcceptance,
  /** When a new design would make the earlier result final, its own exposure applies. */
  afterApproval?: AfterAcceptance,
  merging?: string,
  /** What the owner went on without. */
  leftOut?: LeftOut,
  /** What the owner can go on without now. */
  rest?: Rest,
  /** What somebody else wants to open for this work. Absent once it was sent, declined or put away. */
  wish?: Wish,
  /** Absent once the owner sent something themselves, or let their right count here again. */
  saidNo?: SaidNo,
};

export type ChangeFinding = {
  found: Finding,
  /** What the owner sent last. */
  chosen?: FindingChosen,
  /** What came back since then. */
  answer?: ChangeAnswer,
};

/** All of it replaces what was there. */
export type ChangeInitiative = {
  requestId: string,
  version: number,
  name: string,
  goal: string,
  reachedWhen: string,
  wantedBy?: string,
};

/** Also confirms a link that an agent made. */
export type ChangeLink = {
  requestId: string,
  number: number,
  role: string,
  wants: Array<Wanted>,
  phaseId?: string,
  /** `ArtifactLink.byItself` as on screen, for one that is not confirmed yet. */
  byItself?: Array<ActsThen>,
  lead?: Array<ActsThen>,
  worker?: Array<ActsThen>,
  endsYes?: boolean,
};

/** The same for a note to a phase. The new words count under the approval on screen. */
export type ChangeNote = {
  requestId: string,
  message: string,
  was: string,
  text?: string,
  publication: number,
};

export type ChangeOut = {
  id: string,
  title: string,
  /** What becomes of it and of its pull request. Orchard closes nothing by itself. */
  says: string,
  /** The number of the one that is open, and stays so. */
  pullRequest?: number,
  /** Sending it has not finished, so nobody knows what of it is there. */
  unfinished?: boolean,
};

export type ChangePick = {
  line: string,
  artifact: string,
  head: string,
  review: string,
  merge: boolean,
  withoutChecks: boolean,
};

export type ChangeProject = {
  requestId: string,
  name: string,
  base: string,
  /** Tasks whose design was approved before keep the checks they have. */
  checks: Array<CheckCommand>,
  /** The settings on screen before the change. */
  was: SettingsShown,
};

/**
 * What somebody who did not write a change found in exactly one commit of it. It approves nothing,
 * and says nothing about any other commit.
 */
export type ChangeReview = {
  phaseId: string,
  resultId: string,
  commit: string,
  accountId: string,
  /** The run of that phase which said it. */
  generation: number,
  at: string,
  word: ReviewWord,
  scope: ReviewScope,
  /**
   * Each part of the change that is outside the approved design, in the reviewer's words. Only a
   * claim of theirs.
   */
  outside: Array<string>,
  summary: string,
  /** What it should have looked at and could not. */
  gaps: Array<string>,
  /** The heaviest first. Everybody counts them from 1 in this order. */
  findings: Array<ChangeFinding>,
  /**
   * The phase whose agent made the change. Only that one can repair something. Absent if there is
   * none.
   */
  madeBy?: string,
  /** All steps of the group, including any without a word. */
  reviewerIds?: Array<string>,
  complete?: boolean,
  /** An approval with at least one shared try left. */
  round?: number,
};

/**
 * Where one of several changes of a task stands.
 * - `waits`: for the change that it stands on, or for its turn.
 * - `working`: the agent of the task works on this one now.
 * - `yours`: one of its steps waits for the owner.
 * - `accepted`: all of its steps are, and nobody said that it is merged.
 * - `out`: the design does not have it any more, so nobody works on it. What is open stays open.
 */
export type ChangeState = "waits" | "working" | "yours" | "accepted" | "merged" | "out";

/** An answer about one change. It counts for the last look only. */
export type ChangeThere = {
  taskId: string,
  /** The commit that has the work of the task since the merge. */
  version: string,
  is: ContainsIt,
  /** What the answer rests on. Words of others. */
  says: string,
  link?: string,
};

/**
 * The owner changes what they wrote to an agent, or takes it back. It starts nothing. Refused from
 * the moment on that an agent got it.
 */
export type ChangeWords = {
  requestId: string,
  /** `n` of a message to a Lead or in a thread, as text. */
  message: string,
  /** Its text on screen. */
  was: string,
  /** Left out, it is taken back. */
  text?: string,
};

export type Changed = {
  /** Load these again. If all four are empty, load everything again. */
  tasks: Array<string>,
  projects: Array<string>,
  threads: Array<string>,
  artifacts: Array<string>,
};

/** The same as in a `FileChange`. */
export type ChangedName = {
  path: string,
  added: number,
  removed: number,
  becomes?: FileKind,
};

/** Says itself what it compares, so files can never be shown under another commit's name. */
export type Changes = {
  /** The commit or set-aside ref that was asked for, exactly as asked. */
  of: string,
  from: string,
  /** The commit that `of` names. */
  to: string,
  files: Array<FileChange>,
  /** All others that changed, without what changed in them. */
  more: Array<ChangedName>,
};

export type ChangesMerged = {
  merged: number,
  of: number,
};

/** How to draw a table. Each of these is the name of a column. */
export type Chart = {
  kind: ChartKind,
  x: string,
  /** All in the same unit. */
  y: Array<string>,
  /** The one of `y` that shows how it was before the change. */
  before?: string,
};

export type ChartKind = "line" | "bar";

export type Check = {
  name: string,
  state: CheckState,
  commit: string,
  /** Goes up every time it runs on this commit. */
  attempt: number,
  /** Since when it runs. Absent for one that waits or has ended. */
  startedAt?: string,
  /**
   * The end of its output, bounded. Inert text from the worker's own code. While it waits for room
   * on the disk, Orchard's own sentence about that.
   */
  output?: string,
};

export type CheckCommand = {
  name: string,
  /** Program and arguments. Never a shell string. */
  command: Array<string>,
  /**
   * It may use this computer's own network. Then it can reach every program that listens
   * there. If it listens on all addresses itself, other computers can reach it on a Mac. On Linux
   * it changes nothing: a check reaches only servers that it starts itself, and a result that is
   * no pass says so.
   */
  loopback?: boolean,
};

/** `output` is the end of what it printed, and empty once a later run on that commit replaced it. */
export type CheckNews = {
  name: string,
  state: CheckState,
  commit: string,
  output: string,
};

export type CheckState = "waiting" | "running" | "pass" | "fail" | "cancelled" | "skipped" | "unknown";

export type CheckThen = {
  name: string,
  state: CheckState,
  attempt: number,
};

export type CheckedStep = {
  key: string,
  step: string,
};

/** An existing repository, with the same settings as NewProject. */
export type Checkout = {
  git: string,
  base: string,
  checks: Array<CheckCommand>,
  howToTry?: HowToTry,
};

export type ChoosePerson = {
  requestId: string,
  /** `ArtifactEntry.by_id`. Absent for everybody. */
  person?: string,
  name?: string,
  choose: boolean,
};

export type ChosenBefore = {
  accountId: string,
  asks: Asks,
};

export type ChosenOptional = {
  part: OptionalPart,
  name: string,
  on: boolean,
};

export type ChosenPerson = {
  id: string,
  name: string,
};

export type ClearStorage = {
  requestId: string,
  /** `Measured.clearable` as it was on screen. If any of it changed since, nothing goes. */
  of: Array<ClearThis>,
};

export type ClearThis = {
  is: Clears,
  id: string,
  version: number,
};

export type Clearable = {
  is: Clears,
  id: string,
  /** The project, or the path of the folder that threads read. Not Orchard's words, so inert text. */
  of: string,
  /** What the disk has again without it, at most: a copy can share its blocks with another file. */
  bytes: number,
  /** Another one once something in it changed. */
  version: number,
};

export type Cleared = {
  /** The time of the tap. */
  at: string,
  /** How many went. */
  gone: number,
  /** At most, as `Clearable.bytes`. */
  bytes: number,
  /**
   * How many are cleared and still take room, because the system did not remove them. Orchard
   * tries that again by itself.
   */
  later: number,
  /** How many stayed, because somebody uses them, they changed or they may be the only copy. */
  stayed: number,
};

/**
 * What a tap can clear, because it can be made again. The owner's command brings `downloads` back, and
 * Orchard a `copy` by itself.
 */
export type Clears = "downloads" | "copy";

/**
 * The owner says that it is complete. This drops the tasks in `open` and stops their workers.
 * Everything comes from `Initiative.warning` as it was on screen.
 */
export type Complete = {
  requestId: string,
  version: number,
  results: Array<string>,
  open: Array<SeenTask>,
  unchecked: Array<SeenTask>,
  waitedForBy: Array<string>,
};

/** What completing it now would mean. All of it goes back with the tap. */
export type CompletionWarning = {
  /** The accepted result of each task that has one and is not dropped. */
  results: Array<string>,
  /** These would be dropped and their workers stopped. */
  open: Array<WarnedTask>,
  /** These are done and cannot be checked now. They would stay as they are. */
  unchecked: Array<WarnedTask>,
  /** The tasks elsewhere that wait for one of the open ones. */
  waitedForBy: Array<string>,
};

/** One comparison of a closed field. Exactly one of the others is there. */
export type Condition = {
  field: string,
  is?: string | number | boolean,
  atLeast?: string | number | boolean,
  atMost?: string | number | boolean,
};

export type ConditionHere = {
  /** In words of Orchard's, such as “Test” is “passed”. */
  says: string,
  /** Absent if nobody knows it now. Then it does not hold. */
  holds?: boolean,
};

export type ConfirmMerge = {
  requestId: string,
  shown: string,
};

export type ConfirmPlace = {
  requestId: string,
  /** `Artifact.place` on screen. */
  place: string,
  /**
   * `Artifact.by_itself` as on screen. If something else can happen by itself now, the Host
   * refuses. Absent like an empty list.
   */
  byItself?: Array<ActsThen>,
};

/** `cannot_tell` is no yes: also if the last look could not read it. */
export type ContainsIt = "yes" | "no" | "cannot_tell";

export type Continue = {
  requestId: string,
  /** The command warning shown beside Try anyway, for this run alone. */
  commandWarning?: string,
  accountId: string,
  /** `Account.signedIn` on screen. */
  signedIn?: string,
  publication: number,
  /** `Task.plan.version` on screen. */
  plan: number,
  /** The newest generation on screen, or 0. */
  generation: number,
  /** The commit it would start from, as shown. */
  baseCommit: string,
  /** What the next worker gets, as shown. */
  earlier: Array<string>,
  waiting: Array<string>,
  /** The newest save and set-aside edits on screen. */
  save: number,
  setAside?: string,
  /** Both as in `Start`. */
  pause?: number,
  pace?: number,
  asks?: Asks,
  /**
   * `Phase.newerBase` on screen, if the owner wants it in the work before the worker starts.
   * Orchard merges it. Where files conflict, the worker gets both sides and solves that. Then
   * `baseCommit` is this one.
   */
  newerBase?: string,
  /** As in `Start`. */
  design?: number,
};

/**
 * `Phase.run` on screen, which goes on with the same account, model and effort. Refused if it was
 * at work, if another run than this one asked or made the result, or if anything of this is another
 * one by now.
 */
export type Continues = {
  accountId: string,
  asks?: Asks,
  /** `Account.signedIn` on screen. */
  signedIn?: string,
  /** `Task.plan.version` on screen. */
  plan: number,
  /** The newest revision on screen. */
  newest: number,
  /**
   * `Phase.startsWithout.says` on screen. Without it, or if it says something else by then,
   * nothing goes on that would start without a merge.
   */
  without?: string,
  /** Both as in `Start`. */
  pause?: number,
  pace?: number,
  /** As in `ByItself`. */
  startsFrom: string,
};

export type Corrected = {
  label: string,
  at: string,
  note?: string,
};

/** What one more wait of the task would be about now. */
export type CouldWait = {
  /** The step that the task is at. It and every step after it would wait. */
  step: StepKind,
  /**
   * The tasks that it cannot wait for from there until they are merged, or accepted if they
   * only read.
   */
  not: Array<CannotWait>,
  /** The name of the phase, if `step` is one. */
  phase?: string,
};

export type CreateChoice = {
  /** The account, the kind and exactly what the actions in the sentence do. */
  shown: string,
  who: WhoMay,
  draft: boolean,
  /** Title and text can be words of an agent that the owner did not read. */
  words: boolean,
  says: string,
};

/** Make an empty project without choosing or starting a Lead. */
export type CreateFolder = {
  requestId: string,
  name: string,
  folder: string,
};

export type DecideChanges = {
  requestId: string,
  picks: Array<ChangePick>,
  /** "preview" asks what this selection would do. Only its returned value can commit it. */
  shown: string,
};

export type Decided = {
  kind: ResultVerdict,
  /** The account of the Lead if there is `leadSaid`. */
  by: string,
  at: string,
  note?: string,
  /** The request that sent the owner's note back with this result. */
  receipt?: string,
  /** Present if the Lead accepted it by the owner's setting. This is its own reason. */
  leadSaid?: string,
  /**
   * Present if nobody decided it: every check had passed, and the owner allows that with
   * “Approve and start”.
   */
  byChecks?: ByChecks,
  /**
   * Every required check as it was at that moment, by name. One can run again later. Absent
   * for a decision from before Orchard kept this.
   */
  checks?: Array<CheckThen>,
  /** The number of the project's setting that counted for the phase, also if the owner decided. */
  setting?: number,
  /** What the reviews of exactly this commit had said by then, oldest first. Absent as `checks`. */
  reviews?: Array<ReviewThen>,
};

export type DeclineAction = {
  requestId: string,
};

export type DeclineProposal = {
  requestId: string,
  proposal: number,
};

/** Nobody asks again for the same work, and no right opens anything for the task any more. */
export type DeclineWish = {
  requestId: string,
  wish: string,
};

/** What deleting does, in the words of its kind. */
export type DeleteFlag = {
  title: string,
  changes: string,
  protects: string,
  risk?: string,
};

/** Everything that Orchard has of an archived project goes for good. The owner's repository stays. */
export type DeleteProject = {
  requestId: string,
  /** `ArchivedProject.pause` on screen. */
  pause: number,
  /** The name of the project, as the owner typed it. */
  name: string,
  /** `ArchivedProject.onlyHere` on screen. */
  onlyHere: number,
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
  /** What nobody has written yet in `latest`. Absent if there is nothing like that. */
  untouched?: Untouched,
};

export type DesignEdit = {
  /** Headings of protected sections that changed, such as "Acceptance". */
  protectedSections: Array<string>,
  otherSections: Array<string>,
  /** Open questions that approving `latest` closes. Send them back with the approval. */
  closes: Array<string>,
};

export type DesignFinding = {
  found: Finding,
  /** Absent as long as it is open. */
  answer?: FindingAnswer,
};

/** What somebody who did not write a design found in exactly one version of it. It approves nothing. */
export type DesignReview = {
  resultId: string,
  accountId: string,
  at: string,
  word: ReviewWord,
  summary: string,
  /** What it should have looked at and could not. */
  gaps: Array<string>,
  /** The heaviest first. Everybody counts them from 1 in this order. */
  findings: Array<DesignFinding>,
};

export type DesignRevision = {
  number: number,
  /** Markdown. Show it as inert text: no HTML, images or remote content. */
  text: string,
};

/** A design that an agent or the owner wrote. Nobody approved it by that. */
export type DesignVersion = {
  revision: number,
  /** The owner, or the account whose agent wrote it. */
  by: string,
  at: string,
  /** The number of the yes to the brief that it was written for. */
  accepted: number,
  /** That is the brief that is accepted now. */
  forBrief: boolean,
  /**
   * The runs that got exactly this version to review, oldest first. Whether one ended with a word
   * says the result of that phase.
   */
  reviews: Array<RunOfTask>,
  /** Absent if the owner wrote it. */
  wrote?: RunOfTask,
  /** The newest one that is over. */
  review?: DesignReview,
};

/** How far a task is in which an agent designs with the owner. See decision 022. */
export type Designing = {
  /** The newest brief. */
  brief: DesignRevision,
  /** The designs, oldest first. The owner counts them as v1, v2. */
  versions: Array<DesignVersion>,
  /** The steps that are done for the accepted brief. Another brief does them again. */
  undoes: Array<string>,
  /** Markdown that a new design starts from. */
  template: string,
  /** The owner's newest yes to a brief. It lets agents design and approves nothing. */
  accepted?: Publication,
  /** The newest of `versions`, with its text. */
  design?: DesignRevision,
  /**
   * The step of a review that is open only because the design changed after one. The owner can
   * approve the newest version without it, or start it.
   */
  reviewAgain?: string,
  /**
   * The step of the workflow that reviews the design, while none is complete for the brief of the
   * newest version. An approval waits for it, or says that the owner wants none.
   */
  needsReview?: string,
};

/** In bytes, as everything about storage. */
export type DiskNow = {
  free: number,
  whole: number,
  /** Nothing starts if less than this would stay free. */
  reserve: number,
};

/** What the owner runs so that checks find their downloads. Orchard never does. */
export type Downloads = {
  /** One for each lock file that Orchard knows, those at the top of the repository first. */
  preparing: Array<Preparing>,
  /** How many more there are. */
  more: number,
};

/**
 * A new task that a connected tool wrote down. It is only a text until the owner gives it to a
 * project's Lead, and then it is a text that this Lead reads. The tool also reads what workers wrote, so any of this can be their idea.
 */
export type Draft = {
  number: number,
  readerId: string,
  /** The owner's name for the tool. */
  tool: string,
  /** What the tool named. The project can be paused by now, or not be there any more. */
  projectId: string,
  title: string,
  outcome: string,
  at: string,
  mentions: Mentions,
  /**
   * It is thrown away then, if the owner does not open it before. Absent once they gave it to a
   * Lead.
   */
  goesAt?: string,
  /** The project to whose Lead the owner gave it. */
  givenTo?: string,
  /** Absent if the tool wrote none. */
  design?: string,
};

/** Nothing of the task can start until it is taken up again. Its work is kept. */
export type DropTask = {
  requestId: string,
  /** The publication number on screen, or 0. */
  publication: number,
  /** The accepted result of the whole task: of its last phase that was not left out. */
  resultId?: string,
  /** The workers this stops. */
  stops: Array<SeenWorker>,
  waitedForBy: Array<string>,
  note?: string,
};

/** Nothing of it can start until the owner takes it up again. Its work is kept. */
export type DroppedTask = {
  at: string,
  by: string,
  note?: string,
};

export type EarlierLink = {
  linkId: string,
  shown: string,
  allow: boolean,
};

export type EarlierPublication = {
  linkId: string,
  artifactId: string,
  taskId: string,
  task: string,
  title: string,
  comment: boolean,
  change: boolean,
  shown: string,
};

export type EarlierRepairResult = {
  resultId: string,
  generation: number,
  save: number,
};

export type EarlierReview = {
  taskId: string,
  title: string,
  /** The commit that it was about. */
  version: string,
};

export type EditedStep = {
  askMe?: Array<string>,
  id?: string,
  name: string,
  lane: string,
  purpose: string,
  proof: string,
};

/**
 * What the owner wants with a flag that everyone has.
 * - `take_out`: an agent takes it out of the code.
 * - `is_live`: the change without the flag runs everywhere where people use it.
 * - `delete`: at its source, for good.
 */
export type EndDoes = "take_out" | "keep" | "is_live" | "delete";

/** Nothing more of the task goes to its place without a tap. */
export type EndDrafts = {
  requestId: string,
  /** `AllowsDrafts.number` on screen. */
  number: number,
  /** Withdraw only review starts and replies, keeping draft publication independent. */
  reviewsOnly?: boolean,
};

/** One tap for exactly this flag as it was on screen. */
export type EndFlag = {
  requestId: string,
  does: EndDoes,
  /** `FlagEnd.keepShown` for keeping it, otherwise `FlagEnd.shown`. */
  shown: string,
  /** Why the flag stays, for `keep` only. */
  why?: string,
};

/** After a fresh look the owner's rules count again. */
export type EndHold = {
  requestId: string,
  /** `OwnHold.number` on screen. */
  number: number,
  /** The automatic merge and its conditions as shown by `MergeHold`. */
  afterHold?: string,
};

export type EndPlace = {
  artifactId: string,
  title: string,
  is: PlaceIs,
  /** What its source says, or why nobody knows it. */
  says: string,
};

export type EndRules = {
  requestId: string,
};

export type Ending = "finished" | "asked" | "stopped" | "failed" | "lost";

/** What a worker says about its own work. Everything here is its claim, also what a file shows. */
export type Evidence = {
  claim: string,
  /** Empty if it only shows a file, and so can `observed` be. */
  method: string,
  observed: string,
  commit: string,
  /**
   * False if it is for an older commit, or for a result that was sent back, reopened or
   * overtaken.
   */
  current: boolean,
  /** The result that it was made for. Absent until one is proposed. */
  resultId?: string,
  /** The acceptance case that it is about, in the words of the design it was made for. */
  point?: string,
  file?: EvidenceFile,
  /** The same thing before the change. Both are pictures then. */
  before?: EvidenceFile,
  /** How to draw its table. */
  chart?: Chart,
};

/**
 * A file as it was when the worker attached it. `GET /api/evidence/{id}` has its bytes, but not
 * those of a page.
 */
export type EvidenceFile = {
  id: number,
  /** Where it was in the worker's folder. */
  name: string,
  sort: EvidenceSort,
  /** In bytes. */
  size: number,
  /** In pixels, only of a picture. */
  width?: number,
  height?: number,
  /** Only of a page: where its closed frame is, as long as this Host runs. */
  address?: string,
};

/** What evidence shows. `data` is JSON and `table` a CSV. */
export type EvidenceSort = "picture" | "video" | "text" | "table" | "data" | "page";

export type FailedCheck = {
  name: string,
  attempt: number,
  output: string,
};

export type Fate = {
  state: FateState,
  /**
   * `ChangeWords` or `ChangeNote` can give them another wording. Nobody got them yet, and they are not the reason
   * of a decision.
   */
  mayChange: boolean,
  /** The same call can take them back. Not the first ones of a thread. */
  mayTakeBack: boolean,
  /** When an agent got them last. Absent if none did, or if that was before Orchard wrote it down. */
  at?: string,
};

/**
 * What became of the owner's words to an agent, as far as anybody can say.
 * - `waits`: no agent got them.
 * - `got`: the agent at work asked for its messages and got them. It did not say more yet.
 * - `read`: an agent answered them, or marked them as handled.
 * - `unsure`: an agent got them and said nothing about them. They wait for whoever works next.
 * - `may_work`: the same, but nobody has confirmed yet that this agent has ended.
 * - `unknown`: they are from before Orchard wrote down what an agent got. They wait like `unsure`.
 * - `taken_back`: the owner took them back before any agent got them. Their text is empty.
 */
export type FateState = "waits" | "got" | "read" | "unsure" | "may_work" | "unknown" | "taken_back";

/** A model that the owner marked. It stands first wherever they choose one, and permits nothing. */
export type Favorite = {
  accountId: string,
  /** As the tool lists it, or did. It can be gone by now. */
  model: string,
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

/** `long_text` can have several lines, and only an input is one. */
export type FieldType = "number" | "choice" | "time" | "yes_no" | "text" | "long_text" | "link";

export type FileChange = {
  path: string,
  added: number,
  removed: number,
  /** Unified diff. Absent when the file is binary or too large. */
  patch?: string,
  /** What kind of file it is from now on, if that is news. */
  becomes?: FileKind,
};

/** A `submodule` is only the name of a commit elsewhere. Orchard brings nothing of that. */
export type FileHolds = "ordinary" | "program" | "link" | "submodule";

/** `program` can be run, and `ordinary` cannot be run any more. */
export type FileKind = "program" | "ordinary" | "link";

export type FileWas = "added" | "changed" | "removed";

/** Words of a reviewer who read what somebody else wrote. The place was in the reviewed commit. */
export type Finding = {
  weight: Weight,
  /** What is wrong and who it hurts. */
  text: string,
  /** How the reviewer knows. */
  evidence: string,
  place?: FoundAt,
};

/** Words of the agent that designs. Nobody checked them. */
export type FindingAnswer = {
  became: FindingBecame,
  why: string,
  /** The version that it wrote with this. */
  revision: number,
};

/**
 * What the agent whose work was reviewed says. Nobody checked it.
 * - `repaired`: what it handed in next has it.
 * - `not_followed`: it decided against it, and said why.
 * - `answered`: only in a change. It answered what the owner asked, and the finding is still open.
 */
export type FindingBecame = "repaired" | "not_followed" | "answered";

/** What the owner wants of the agent that made the change. `ask` needs words. */
export type FindingChoice = "follow" | "set_aside" | "ask";

export type FindingChosen = {
  /** Counted from 1 in the order of the review. */
  finding: number,
  choice: FindingChoice,
  /** In the owner's own words. Empty if they wrote none. */
  words: string,
};

export type FinishPullRequest = {
  requestId: string,
  shown: SendingShown,
  /** `SentPullRequest.becomes.byItself` as on screen. The Host refuses if more can happen by itself now. */
  byItself?: Array<ActsThen>,
};

export type FixedInput = {
  name: string,
  title: string,
  /** `{version}` in it stands for the version on screen. */
  value: string | number | boolean,
  /** What the kind calls this value. */
  valueTitle?: string,
};

/** The way of a flag from everyone having it to nobody asking for it. */
export type FlagEnd = {
  /** The two last points of its bar. */
  outOfCode: StepIs,
  deleted: StepIs,
  /** Why it is where it is, in Orchard's words. */
  now: string,
  /** It waits for the owner. */
  asks: boolean,
  /** Something is wrong that does not pass by itself. */
  wrong: boolean,
  /** The owner keeps the flag. */
  kept: boolean,
  /** Nothing is left to do. */
  over: boolean,
  /** What the owner can do with it now. */
  can: Array<EndDoes>,
  /** Stands for everything that taking out, confirming live or deleting rests on. */
  shown: string,
  /** The flag and its uses, for keeping it. */
  keepShown: string,
  /** Where the change without the flag has to run, once it is merged. */
  places: Array<EndPlace>,
  /** Until when the design leaves it there. */
  until?: string,
  /** When it was over. */
  at?: string,
  /** What an agent is told that takes it out. It is there if the owner can do that now. */
  tells?: string,
  /** Whether somebody still reads it. It is there once the change is merged. */
  reads?: string,
  /** The first files of the newest base branch that have its name. Without it nobody could look. */
  names?: Array<string>,
  /** It is there if the owner can delete the flag now. */
  delete?: DeleteFlag,
};

export type FolderKind = "bundle" | "pack" | "kind";

/** A folder of the owner's, and the commit of it that the newest run got a copy of. */
export type FolderRead = {
  /** Absolute real path. */
  folder: string,
  at: ReadAt,
};

/** What the owner can choose a repository from. */
export type Folders = {
  /** The real path of the folder that holds them. */
  at: string,
  /** Repositories first, and at most 200. */
  folders: Array<OneFolder>,
  /** How many more there are. */
  more: number,
  /** The folder around it. */
  up?: string,
};

/** What the kinds say about a text that the owner pasted. */
export type Found = {
  found: Array<FoundArtifact>,
  /**
   * What a kind said that is about this text and could not find it, one sentence each. Also if a
   * kind waits for the owner's yes.
   */
  problems: Array<string>,
  /** If nothing was found, why the kinds that were asked do not know this text. */
  hints: Array<string>,
};

export type FoundArtifact = {
  kindId: string,
  /** The kind's own ID of it. */
  theirs: string,
  title: string,
  link?: string,
  /** Where it is, if the kind knows that. As in `ArtifactSummary.place`. */
  place?: string,
  /** If Orchard has it already. */
  artifactId?: string,
};

export type FoundAt = {
  file: string,
  /** Of the whole file, from 1. */
  line?: number,
};

/** Which task a short name is about. */
export type FoundTask = {
  taskId: string,
};

export type FreshProject = {
  name: string,
  /** The whole path on screen. It must be unused unless a checkout is named. */
  folder: string,
  checkout?: Checkout,
};

/**
 * Where something that the owner changed about a kind stands: for everywhere, or for this place.
 * What is in neither is the kind's.
 */
export type FromYou = "everywhere" | "place";

/** The project goes on, and with it what starts by itself. */
export type GoOn = {
  requestId: string,
  /** `Paused.number` on screen. */
  pause: number,
  /** `Pausing.starts` on screen. */
  starts: Array<SeenStart>,
};

/**
 * The owner answered with Answer and continue, and the phase did not go on yet. Any other start of
 * it uses this up.
 */
export type GoesOn = {
  /** Send it back with Ask me first. */
  number: number,
  accountId: string,
  /** False once it ended. `says` then has the reason, and the owner can still continue it. */
  holds: boolean,
  /** A sentence. */
  says: string,
  /** As in `StartsItself`. */
  stuck?: string,
};

export type GoesOnThen = {
  taskId: string,
  title: string,
  phaseId: string,
  name: string,
  /** The run whose agent goes on. A newer one of the same phase is another agent. */
  generation: number,
  accountId: string,
  /** True for one that ended at a limit. The others waited for news of something outside. */
  afterLimit?: boolean,
  /** Why it does not go on at once. */
  detail?: string,
};

/**
 * The owner handed the thread to the Lead of this project, up to its message `newest` and with
 * nothing that came after it. Whether the Lead read it is not known.
 */
export type HandedTo = {
  projectId: string,
  newest: number,
  at: string,
};

export type HandleNews = {
  requestId: string,
  news: Array<number>,
  /** The next agent gets it. False if nobody needs it. */
  send: boolean,
};

/** A separate permission for this builder to read reviews on the draft approved with it. */
export type HandleReviews = {
  phaseId: string,
  accountId: string,
  /** Individually chosen writers. Never everyone. */
  reviewers: Array<string>,
  /** Across all conversations on this draft, from 1 to 10. */
  starts: number,
  /** Answered rounds per conversation, from 1 to 3. */
  rounds: number,
  /** May reopen accepted work for small requests inside the approved design, using the task’s tries. */
  repair?: boolean,
  /** May post the builder’s answers to this draft. */
  answer: boolean,
};

/**
 * The owner steers an agent: their words are kept like all others, and Orchard tells the agent that
 * something waits. It then takes all that waits.
 */
export type Hears = {
  /** One sentence: why this run cannot be told while it works. Absent if it can. */
  whyNot?: string,
  /**
   * When it was told last, as far as nobody refused that. Whatever of the owner's was written before
   * that and waits is on its way.
   */
  toldAt?: string,
  /**
   * One sentence: why the newest try did not reach it. What the owner wrote after `toldAt` and before
   * `notToldAt` waits as with Queue.
   */
  notTold?: string,
  /** When that try was. */
  notToldAt?: string,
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
  /** `Run.generation` of the one that asked. Only that one can go on with an answer. */
  generation: number,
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

/** Nothing merges it from then on, also no tap. It counts from an old page too. */
export type HoldMerge = {
  requestId: string,
};

/**
 * - `observe`: it is on the page and goes to nobody.
 * - `batch`: it goes along with the next messages of the task's agent.
 * - `wake`: it also ends a wait.
 */
export type How = "observe" | "batch" | "wake";

/**
 * How the owner tries a result of the project themselves, in a browser. It is no check and proves
 * nothing. The program has to listen on the port that `PORT` names, and stay in the foreground.
 */
export type HowToTry = {
  /** Program and arguments. Never a shell string. */
  command: Array<string>,
  /** The address to open there, from its first slash, such as `/needs`. */
  opens: string,
  /** The owner's line beside the link, such as what it does not show. */
  note?: string,
};

/** One task goes on while its project stays paused, or is held again. */
export type InPause = {
  requestId: string,
  /** `Paused.number` on screen. */
  pause: number,
  /** `Task.pace` on screen. */
  pace: number,
  /** Workers shown waiting for disk space. Absent when none were shown. */
  waits?: Array<SeenWorker>,
};

export type Inbox = {
  /** In the order that the owner chose. An answer of the Lead is among them until they looked at it. */
  items: Array<InboxItem>,
  sorted: Sorted,
  /**
   * The items under `needs_you`, and `asks`, `leads`, `proposals`, `threads` and `drafts`, all in one
   * order. Every view keeps it.
   */
  lines: Array<InboxLine>,
  /**
   * The initiatives that ask whether they are complete. They need the owner like the items
   * under `needs_you`, but belong to no task. One in a paused project is not among them.
   */
  asks: Array<string>,
  /**
   * How many runs wait until the owner looked for an agent that a plugin started.
   * `GET /api/left-runs` has them.
   */
  leftRuns: number,
  /**
   * The kinds of artifacts whose files changed since the owner agreed, while something of them is
   * linked. `GET /api/kinds` has them.
   */
  kinds: Array<string>,
  /**
   * The projects in which a message to the Lead waits for a tap of the owner, because
   * nothing starts it by itself. `POST /api/projects/:id/lead/messages` without a text does.
   */
  leads: Array<string>,
  /**
   * The Leads' lists of new tasks that wait for the owner, each once.
   * `GET /api/projects/:id/proposals` has them.
   */
  proposals: Array<ListWaits>,
  /** The threads in which a message waits for a tap of the owner. See `Thread.waits`. */
  threads: Array<string>,
  /**
   * The numbers of the drafts of connected tools that wait for the owner. `GET /api/drafts`
   * has them.
   */
  drafts: Array<number>,
  /**
   * The paused projects in which something waits that would ask otherwise. None of it is in
   * the numbers and lists above.
   */
  paused: Array<WaitsThere>,
  /** One question about automatic actions on open pull requests published before the update. */
  earlier?: Array<EarlierPublication>,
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
  artifactId?: string,
  actionId?: string,
  /** The change that it is about, if its task has several. */
  changeId?: string,
  /**
   * How many open questions of one run this stands for, if there is more than one. `requestId`
   * is the first of them. Those that the Lead has are not counted while others wait for the owner.
   */
  questions?: number,
  /** Of `approve_design`, if nobody reviewed the newest version. */
  unreviewed?: Unreviewed,
  /** Why somebody proposed the action, in the words of an agent or a kind. Show it as a quote. */
  why?: string,
  /** What the worker said or did last, while it is at work. */
  step?: LatestStep,
  /**
   * The yes is to a design, and not to the brief of a task where nobody designs. Only with
   * `approve_design`.
   */
  isDesign?: boolean,
};

/**
 * `pull_request` is one that did not get to the end. It waits for Finish or for another one.
 * `to_open` is accepted work whose pull request nobody but the owner opens, or adds to. `detail` says
 * which of the two.
 * `to_merge` is an accepted pull request ready for the owner to merge.
 * `to_settle` is accepted work that GitHub calls merged and that Orchard does not find. Only the
 * owner can say whether it is in.
 * `wish` is a pull request that somebody else wants to open for accepted work, see `Task.wish`.
 * `action` is one of an artifact that waits for the owner's yes, or of which nobody knows whether
 * it happened. `news` is what somebody wrote there, which goes to no agent before the owner sends
 * it. `rollout` is a flag that stands still until the owner answered, see `Task.rollouts`.
 */
export type InboxKind = "question" | "result" | "stopped" | "continue" | "accept_brief" | "approve_design" | "start" | "working" | "waiting" | "lead_answered" | "done" | "branch" | "pull_request" | "action" | "news" | "wish" | "to_open" | "rollout" | "to_settle" | "to_merge";

/** One line of what needs the owner. */
export type InboxLine = {
  of: LineOf,
  id: string,
  priority: Priority,
  /** How many tasks stand still behind it, also those that wait for one of these. */
  holdsUp: number,
  /** Of a `list`, see `ListWaits`. */
  message?: number,
  /** Since when it waits, if anybody knows. */
  since?: string,
};

/**
 * An open pull request at the project's place. All texts and names in it are
 * theirs, so show them as inert text. The first four fields say what was looked at, as a
 * connector will.
 */
export type Incoming = {
  /** This very look. Only the last one of a project can start a review, and only one. */
  look: string,
  /** Such as `github.com`. */
  host: string,
  id: VersionOf,
  /** The commit. Everything here is about exactly this one. */
  version: string,
  readAt: string,
  link: string,
  title: string,
  text: string,
  /** The text goes on at GitHub. */
  textCut: boolean,
  /** The branch it is for. */
  onto: string,
  /** The commit where it left that branch. `files` are what changed since. */
  base: string,
  whose: Whose,
  /** Those that a coding tool would follow come first. */
  files: Array<TheirFile>,
  /** How many more there are. */
  more: number,
  /** How many of all a coding tool would follow. */
  steering: number,
  /** What a tap on Start approves, in full. */
  design: string,
  /** The names of the project's checks that can run its code, if the owner wants that. */
  checks: Array<string>,
  /** Those that never do, because they open this computer's own network. */
  keptOut: Array<string>,
  /** The newest review of the same pull request, of whatever commit. */
  earlier?: EarlierReview,
  /** Absent if that account was removed. */
  author?: string,
  /** The repository with the branch, if that is not the place. Absent if it was removed too. */
  copy?: string,
};

export type Initiative = {
  warning: CompletionWarning,
  rulesRest: Array<RulesRest>,
  id: string,
  projectId: string,
  priority: Ranked,
  name: string,
  /** Empty if the owner did not say it, and so is the next one. */
  goal: string,
  /** How anybody can see that the goal is reached. */
  reachedWhen: string,
  /** Goes up with every change of the lines above, and when it is completed or opened again. */
  version: number,
  state: InitiativeState,
  /** Its tasks, oldest first. */
  tasks: Array<string>,
  /** Its workers that are not confirmed stopped. */
  running: Array<RunningWorker>,
  /** A day such as 2027-01-30. */
  wantedBy?: string,
  /** When the owner said that it is complete, and who that was. */
  confirmedAt?: string,
  confirmedBy?: string,
};

/**
 * - `empty`: no task, or all of them were dropped.
 * - `asks`: nothing in it is open. The owner is asked whether it is complete.
 * - `open_again`: the owner opened it again and nothing got done since, so it does not ask.
 * - `completing`: confirmed, and a worker in `running` has not stopped yet.
 */
export type InitiativeState = "empty" | "under_way" | "asks" | "open_again" | "completing" | "completed";

export type InitiativeSummary = {
  id: string,
  projectId: string,
  priority: Ranked,
  name: string,
  /** Empty if the owner did not say it, and so is the next one. */
  goal: string,
  /** How anybody can see that the goal is reached. */
  reachedWhen: string,
  /** Goes up with every change of the lines above, and when it is completed or opened again. */
  version: number,
  state: InitiativeState,
  /** Its tasks, oldest first. */
  tasks: Array<string>,
  /** Its workers that are not confirmed stopped. */
  running: Array<RunningWorker>,
  /** A day such as 2027-01-30. */
  wantedBy?: string,
  /** When the owner said that it is complete, and who that was. */
  confirmedAt?: string,
  confirmedBy?: string,
};

/**
 * What a rule lets one input be: `is` alone, or `from` with `step`, or limits. `at_least` and
 * `at_most` can stand with `from` too.
 */
export type InputLimit = {
  name: string,
  is?: string | number | boolean,
  /** The field with a number that it starts from. */
  from?: string,
  /** How far from there. It can be below 0. */
  step?: string | number | boolean,
  atLeast?: string | number | boolean,
  atMost?: string | number | boolean,
};

export type InputValue = {
  name: string,
  value: string | number | boolean,
};

/**
 * The agent at work ends now and goes on with this message of the owner first, which waits already.
 * Refused if it got the message, if another agent is at work, or if it cannot go on. Then it works on.
 */
export type InterruptWith = {
  requestId: string,
  /** As in `ChangeWords`. */
  message: string,
  /** Its text on screen. */
  was: string,
  /** Of the run at work on screen. */
  generation: number,
};

/** The same with a note to a phase. */
export type InterruptWithNote = {
  requestId: string,
  message: string,
  was: string,
  generation: number,
  publication: number,
};

/** The owner's words stand among the others in any case, and the next run gets them. */
export type Interrupted = {
  /** The same agent goes on with them by itself, as soon as the end of this run is certain. */
  goesOn: boolean,
  /** One sentence, once nothing goes on because of it: why. */
  why?: string,
};

/**
 * How much of the account's limit the owner keeps for themselves. Below it nothing new starts by itself,
 * also not what they approved beforehand. What runs goes on, and their own taps still start something.
 */
export type KeepsRest = {
  /** Absent if they keep nothing. `SetKeeps` sends it back. */
  percent?: number,
  /** Why they can keep nothing here, in a sentence. */
  locked?: string,
};

/**
 * What Orchard can do without a tap. `answer` is any words on a pull request, `flag` is more people for
 * a flag, and `outside` is whatever else a rule does there.
 */
export type KeptAction = "start" | "accept" | "push" | "open" | "answer" | "merge" | "flag" | "outside";

export type KeptAnswer = {
  /** When the tool said last that it can be used. */
  at: string,
  /** What went wrong since then. */
  why: string,
};

export type KeptAt = "workflow" | "task" | "space" | "project" | "initiative";

/** Why something waits for a tap although a rule, a Lead or an approval would let it go on. */
export type KeptForPerson = {
  action: KeptAction,
  /** One sentence. */
  says: string,
  level: KeptAt,
  /** The project or the initiative. Absent for the space. */
  id?: string,
};

export type KeptHere = {
  /** Send it back to end it. Another one if the owner said it anew. */
  number: number,
  by: string,
  at: string,
};

/** What Orchard knows about one sort of artifacts, from one folder. All of it is the maker's words. */
export type Kind = {
  /** Its name, such as `example/switch-file`. In an address, escape its slash. */
  id: string,
  version: string,
  title: string,
  description: string,
  /** Absolute real path. */
  folder: string,
  /** It came with Orchard. Its program needs a yes all the same. */
  own: boolean,
  /**
   * What Orchard runs for each question. It has the rights of the owner, also when it only
   * looks.
   */
  command: string,
  reaches: Array<string>,
  /** Stands for all of its files. `AgreeToKind` sends it back. */
  shown: string,
  finds: Array<KindFinds>,
  fields: Array<KindField>,
  entries: Array<KindEntry>,
  events: Array<KindEvent>,
  actions: Array<KindAction>,
  moments: Array<string>,
  /** It can open a new one from an accepted commit. */
  creates: boolean,
  hasPanel: boolean,
  /** It can say whether one contains the change of a task. */
  contains: boolean,
  /** What is different from what the owner agreed to before, by its place in the folder. */
  changed: Array<string>,
  /** Those whose entries go to an agent without a tap. */
  people: Array<ChosenPerson>,
  /** The same for everybody. */
  everyone: boolean,
  /**
   * What stands still without it. Only for a kind that can be taken out, which is one with
   * `copiedFrom`.
   */
  uses: Array<KindUse>,
  /** What only the owner knows, with the value that counts everywhere. */
  settings: Array<KindSetting>,
  /** What is different for the owner. It is already in `fields`, `actions` and `settings`. */
  override?: KindOverride,
  /** The kind says of each artifact where it is, and something can be different there. */
  place?: KindPlace,
  /** It can follow named parts, such as automatic checks. */
  parts?: KindParts,
  /** The folder that the owner named. Orchard runs a copy of its own, in `folder`. */
  copiedFrom?: string,
  /**
   * A newer copy, which runs only once the owner agrees to it. Until then this one stays in
   * force. Its `changed` says which files are other ones.
   */
  newer?: Kind,
  icon?: string,
  /** The command whose output it gets as a token. */
  token?: string,
  /** When the owner agreed to it as it is now. */
  agreedAt?: string,
  /**
   * When the owner agreed to it last, also if its files have changed since and it does not run.
   * `TakeBackKind` sends this back.
   */
  yesAt?: string,
  /** Why it could not look at anything the last time. */
  why?: string,
};

export type KindAction = {
  name: string,
  title: string,
  says: string,
  input: Array<KindInput>,
  /** What is different afterwards. `{percent}` stands for that input. */
  changes: string,
  /** What cannot have changed since the version that was seen. */
  protects: string,
  /** Conditions for a rule. They count only once the owner saved them. */
  suggests: Array<Condition>,
  /** Orchard adds these to each rule. Show them as fixed. The owner's own tap does not need them. */
  always: Array<Condition>,
  /** If one of these is known not to hold, the action cannot work now, so do not offer it. */
  possibleIf: Array<Condition>,
  /** Other people see what it does. */
  seenByOthers: boolean,
  canBeUndone: boolean,
  /** Whole conditions under one name, for a rule by itself. `SetRule.when` names one. */
  choices: Array<KindChoice>,
  /**
   * Stands for this action as it is here: the files of its kind, and what the owner changed about
   * it. `ActOnArtifact` and `SetRule` send it back, so a yes is one to these words.
   */
  shown: string,
  /** Inputs with a value that nobody can change. The question shows them. */
  fixed: Array<FixedInput>,
  /** What a form begins with, before `startsWith`. */
  starts: Array<InputValue>,
  /** What of it is the owner's, by `title`, `says`, `does`, `who`, `with.<input>`, `starts.<input>`. */
  from: {
  [key in string]: FromYou },
  /** Somebody else can do something because of it, such as a bot that reads a comment. */
  canAsk: boolean,
  /** The title of the action whose place it took. Nobody can reach that one here. */
  standsInFor?: string,
  /** What nobody can compare once this one was sent. Show it with each question and each rule. */
  unprotected?: string,
  /**
   * Nobody knows for sure where the artifact is, and somewhere the owner changed this action. Show it
   * with each question and each rule. Until that is known, only the owner's own tap does it.
   */
  unsure?: string,
  /** Why nobody can do it, such as that the kind lost what it needs. */
  rests?: string,
  /** It ends a draft, so it is always the owner's own tap. Offer no rule for it. */
  onlyYou?: boolean,
  /** What it cannot protect. Show it with each question and each rule. */
  risk?: string,
  /** It can only ask for the change, and what comes of that is known later. */
  later?: KindLater,
};

export type KindChoice = {
  name: string,
  title: string,
  says: string,
  conditions: Array<Condition>,
};

export type KindEntry = {
  name: string,
  title: string,
};

export type KindEvent = {
  name: string,
  says: string,
  suggests: How,
};

export type KindField = {
  name: string,
  title: string,
  type: FieldType,
  /** It can hold no words of others. Only such a field can be in a condition. */
  closed: boolean,
  values: Array<string>,
  /** What to show for a value. One that is not here stands for itself. */
  valueTitles: {
  [key in string]: string },
};

export type KindFinds = {
  says: string,
  example: string,
  starts: Array<string>,
};

export type KindInput = {
  name: string,
  title: string,
  type: FieldType,
  values: Array<string>,
  valueTitles: {
  [key in string]: string },
  /**
   * If there are any, the value is the `id` of an entry with one of these as its `sort`, which
   * has to be there now.
   */
  entries: Array<string>,
  optional: boolean,
  /** The field whose present value the form begins with. Only what is sent counts. */
  startsWith?: string,
  /** The field that names those of `values` that can work now, with commas. */
  valuesFrom?: string,
  atLeast?: string | number | boolean,
  atMost?: string | number | boolean,
};

export type KindLater = {
  /** After that long without an outcome there was no answer. */
  minutes: number,
  /** The part of the artifact that tells how it went, such as a job. */
  part?: string,
};

export type KindOverride = {
  /** Another one after each change. `SetOverride` sends it back. */
  number: number,
  /** As the owner wrote it. */
  text: string,
  /** What it changes, a sentence for each. */
  changes: Array<string>,
  /**
   * What does not fit the kind any more. Only that counts for nothing, and nothing else takes its
   * place.
   */
  rests: Array<OverrideProblem>,
  /** No artifact is from there, so the name can be wrong. */
  unusedPlaces: Array<string>,
  by: string,
  at: string,
};

export type KindParts = {
  /** What it calls one of them. */
  title: string,
  /** The kind's words for `AskedOutside.outcome`. */
  outcomes: {
  [key in string]: string },
};

export type KindPlace = {
  title: string,
  example: string,
};

export type KindSetting = {
  name: string,
  title: string,
  value: string | number | boolean,
  from?: FromYou,
};

/** An artifact that is linked, or a rule of the owner. */
export type KindUse = {
  id: string,
  says: string,
  artifactId?: string,
};

export type Kinds = {
  /** These come first, because something is to be done about them. */
  refused: Array<Refused>,
  /**
   * Kinds that are not there any more, while artifacts of them are linked. They stay as they
   * were read last.
   */
  missing: Array<string>,
  attached: Array<Kind>,
  /**
   * A folder with a `kind.json` in here is attached as well when the page asks again. Its program
   * does not run before the owner agrees.
   */
  folder: string,
};

/** The first line of it, cut if it is long. `kind` is `said`, `ran` or `edited`. */
export type LatestStep = {
  kind: LogKind,
  text: string,
  at: string,
};

/** Questions go to the project's Lead first. It cannot decide a design or give permission. */
export type Lead = {
  accountId: string,
  /** A worker's question may start it. Always false on a Claude plan. */
  startsItself: boolean,
  status: LeadStatus,
  /**
   * Orchard still cleans up after the last run, so no other one can start yet. True from the
   * moment it is stopped, before `run` has an end. If it takes long, the log says why.
   */
  isEnding: boolean,
  /** Questions and results that it got since the owner last did something in the project. */
  had: number,
  /** Questions it has not settled yet. Its next run gets them. */
  waiting: Array<Message>,
  /** Check the sign-in before allowing questions to start it again. */
  signInNotice?: string,
  /** What its next run asks its tool for. Absent if the owner chose nothing. */
  asks?: Asks,
  run?: Run,
  /** Why a question would skip the Lead now, in plain words. */
  detail?: string,
};

/** Something that the owner did to the Lead between two messages. */
export type LeadMark = {
  /** Goes up with every line. A tap for the Lead sends back the last one below the last message. */
  n: number,
  at: string,
  what: MarkKind,
  /** Only for `changed`. Absent if the project had no Lead before, or has none after it. */
  was?: Agent,
  now?: Agent,
  /** The generation of the run that this stopped. */
  ended?: number,
};

/**
 * What the owner and the project's Lead wrote to each other. A Lead's message is a word and
 * decides nothing.
 */
export type LeadMessage = {
  n: number,
  from: With,
  /** The owner's name, or the ID of the account that the Lead ran on. */
  by: string,
  at: string,
  text: string,
  /** The lines across the conversation right below this message, oldest first. */
  marks: Array<LeadMark>,
  /** The request that sent these words, on the owner's page. Absent for older messages. */
  receipt?: string,
  /**
   * Only for the owner's. It starts nothing by itself. If the Lead is not at work, what
   * `waits` needs a tap.
   */
  state?: TalkState,
  /** Only for the owner's. */
  fate?: Fate,
  /** Only for the owner's: the thread that they handed over with it. */
  thread?: WithThread,
  /** Only for the owner's. */
  about?: About,
  /** Only for the owner's: where they want what they ask for. */
  initiative?: WishedIn,
  /** Only for the owner's: what a connected tool wrote, which they gave the Lead to read. */
  draft?: WithDraft,
  /** Only for the Lead's: which model it was. */
  ran?: Ran,
};

/** Who has a result that the owner lets the Lead accept. The owner may decide it in any case. */
export type LeadOffer = {
  with: With,
  /** Why the owner has it. Absent if they took the setting back. */
  because?: string,
  /** What the Lead wrote when it left it to the owner. */
  note?: string,
  /** What the Lead would ask the worker to change. The worker gets only what the owner sends. */
  repair?: string,
};

export type LeadShown = {
  accountId: string,
  startsItself: boolean,
  asks?: Asks,
};

export type LeadStatus = "idle" | "working" | "stopped";

/** Goes on without the phases of `Task.rest`. */
export type LeaveOut = {
  requestId: string,
  rest: Rest,
  effects?: Array<AcceptanceFact>,
};

/**
 * Leaves one as it is that did not get to the end. It changes nothing at GitHub, and the owner
 * can still finish it.
 */
export type LeavePullRequest = {
  requestId: string,
  shown: SendingShown,
  /** How far it came, as it was on screen. */
  problem: string,
};

/** Put the earlier result back on the task for a fresh decision. */
export type LeaveRepair = {
  requestId: string,
  resultId: string,
  generation: number,
  save: number,
};

export type LeftBranch = {
  host: string,
  repository: string,
  branch: string,
};

export type LeftOf = {
  /** Stable within the account. A source may have two rows with the same name. */
  key?: string,
  name?: string,
  /** Decimal text preserves large integer counts. */
  used?: string,
  total?: string,
  unit?: string,
  /** Only for a percentage window understood by the tool adapter. Rounded down. */
  left?: number,
  /** A fraction of a percent can be left even at zero above. */
  usedUp?: boolean,
  /** The models that share this limit, in the tool's words. Absent if it makes no groups. */
  of?: string,
  /** When it starts again. Absent if the tool does not say. */
  resets?: string,
  /** Absent wherever it would be a guess, such as without a time to start again. */
  pace?: Pace,
};

/**
 * These phases have no result, and nobody reviewed the work in them. The change counts as accepted
 * all the same. It ends if that result is reopened or a design is approved again.
 */
export type LeftOut = {
  /** Send it back to bring them back. */
  id: string,
  phaseIds: Array<string>,
  by: string,
  at: string,
  /** The work was sent without them, or can have been. So they cannot be brought back. */
  sent: boolean,
};

/**
 * A run whose agent a plugin started, before Orchard started agents only by itself. Nothing else starts
 * beside it until the owner looked for that agent. `Looked` says that they did.
 */
export type LeftRun = {
  phaseId: string,
  generation: number,
  /** What it was for, and where to look. */
  says: string,
  /** When its agent started. */
  since: string,
  /** Where it works, if it still does. An absolute path. */
  folder: string,
  /** The name of the account that it ran on. */
  account: string,
  /** The folder that the plugin was attached from. It can be gone. */
  plugin?: string,
  /**
   * The folder with what the plugin wrote down about this run, if it is still there. It can name the
   * conversation. No Orchard deletes it before the project.
   */
  notes?: string,
};

/** Whether a connected tool may leave drafts from now on. Those that it left stay. */
export type LetDraft = {
  requestId: string,
  allow: boolean,
  /** `Reader.choice` as it was on screen. */
  choice: number,
};

/**
 * Whether the provider of models of this account gets the words of this log. The yes counts for every
 * flag of the project until it is taken back, and an agent that reads it now is stopped with that.
 */
export type LetLogsGo = {
  requestId: string,
  artifactId: string,
  accountId: string,
  yes: boolean,
};

/** For a design that is approved already. `Approval.rollouts` does it with the approval. */
export type LetMove = {
  requestId: string,
  /** Both of the approval on screen. It has to be the one of the newest version. */
  publication: number,
  revision: number,
  /** Each flag of the design, in that order. */
  rollouts: Array<ReadPlan>,
};

/** The owner's right counts for this task again, for what they accept or somebody asks for from now on. */
export type LetRuleCount = {
  requestId: string,
  /** `SaidNo.id` */
  no: string,
  /** `SaidNo.rule` */
  rule: number,
};

/** From now on the owner's rules act for these tasks again, as they were on screen. */
export type LetRulesAct = {
  requestId: string,
  tasks: Array<RestShown>,
};

export type LimitBackup = {
  accountId: string,
  /** Nothing goes on by itself there. The owner taps. */
  taps: boolean,
  /** Why it cannot be one, in a sentence. */
  whyNot?: string,
};

/**
 * What the owner chose for the moment when a run on a task ends at the limit of this account. Without
 * a choice that holds nothing follows, and they are asked.
 */
export type LimitChoice = {
  /** Of the newest one, or 0. `SetAtLimit` sends it back with `holds`. */
  number: number,
  /**
   * It ends if one of its accounts, who is signed in there or the named model changes, and it never
   * comes back.
   */
  holds: boolean,
  /** Every other account. None if `locked`. */
  backups: Array<LimitBackup>,
  /** Why the owner can choose nothing here, in a sentence. */
  locked?: string,
  step?: LimitStep,
  /** Where it goes on: the account itself, or the backup. */
  accountId?: string,
  /** The model that they named for it. */
  asks?: Asks,
  at?: string,
  /** Why it counts no more, in a sentence. Absent if they took it back. */
  ended?: string,
};

/**
 * What follows when a run on a task ended at the limit of its account.
 * - `reset`: the same agent goes on when the limit starts again.
 * - `lighter`: it goes on at once with another model of the same account.
 * - `backup`: it goes on at once on another account. A new agent begins there, with the brief and
 * what was saved.
 */
export type LimitStep = "reset" | "lighter" | "backup";

export type LimitWait = {
  taskId: string,
  phaseId: string,
  title: string,
  step: string,
  model?: string,
  why?: string,
  until?: string,
};

/**
 * What a line of the inbox is about, and whose ID it has. `list` and `lead` have the project's,
 * and `draft` the number of the draft.
 */
export type LineOf = "item" | "initiative" | "list" | "lead" | "thread" | "draft";

/** One choice for each of `ProposalLine.optional`. */
export type LineOptional = {
  key: string,
  chosen: Array<ChosenOptional>,
};

export type LineStart = {
  /** Here phaseId is the step name. */
  choices?: Array<StepChoice>,
  agents?: Array<StepAgent>,
  key: string,
  accountId: string,
  /** `Account.kind` and `Account.signedIn` on screen. */
  kind: AccountKind,
  signedIn?: string,
  asks?: Asks,
};

export type LinkArtifact = {
  requestId: string,
  kindId: string,
  theirs: string,
  /**
   * `FoundArtifact.place` as on screen. If the first reading says another one, what is different
   * there waits for the owner's `ConfirmPlace`.
   */
  place?: string,
  taskId: string,
  role: string,
  /** The events that are not here come as the kind suggests. */
  wants: Array<Wanted>,
  phaseId?: string,
  /** `WouldAct.byItself` as on screen. The Host refuses if more can happen by itself now. */
  byItself?: Array<ActsThen>,
  /** `WouldAct.lead` as on screen. The Host refuses if the Lead can trigger something else now. */
  lead?: Array<ActsThen>,
  /** `WouldAct.worker` as on screen. The Host refuses if a worker can trigger something else now. */
  worker?: Array<ActsThen>,
  endsYes?: boolean,
};

export type LinkChoice = {
  linkId: string,
  shown: string,
  comment?: boolean,
  change?: boolean,
};

export type ListFor = {
  n: number,
  text: string,
};

/** A list of new tasks that waits for the owner. A project has one for each message of theirs. */
export type ListWaits = {
  projectId: string,
  /** See `Proposal.message`, by its number. */
  message?: number,
};

export type LogAgent = {
  accountId: string,
  /** The owner lets its provider of models have the words of this log, see `LetLogsGo`. */
  getsThem: boolean,
  /** Why it cannot read them, whatever the owner lets it have. */
  whyNot?: string,
};

/**
 * `room` is what the program in the closed room of a run printed. It is no agent. Most of it only
 * helps to find a fault, so it is no problem by itself.
 */
export type LogKind = "said" | "ran" | "edited" | "orchard" | "room" | "problem";

export type LogLine = {
  n: number,
  /** The number of the run that it belongs to. */
  run: number,
  at: string,
  kind: LogKind,
  text: string,
  /** It goes on where the line of kind `said` before it ended, with nothing between them. */
  goesOn?: boolean,
  step?: AgentStep,
};

export type LogReading = {
  /** Who had the flag, such as "10%". */
  share: string,
  says: LogsWere,
  at: string,
  /** Those of the agent, who read what strangers wrote. Or why there was no answer. */
  words?: string,
};

/** What an agent said of the logs of a step. `reads`: it reads them now. */
export type LogsWere = "reads" | "clear" | "found" | "cannot_tell";

export type LookAgain = {
  requestId: string,
};

/** Without `text` it is what taking all of it away would change. */
export type LookAtOverride = {
  requestId: string,
  text?: string,
};

export type LookAtRule = {
  requestId: string,
  taskId: string,
  action: string,
  shown: string,
  scope: string,
  who: WhoMay,
  conditions: Array<Condition>,
  input: Array<InputLimit>,
  everyHours?: number,
  when?: string,
  again?: Again,
};

/** The owner looked for the agent of this run, and it does not work any more. */
export type Looked = {
  requestId: string,
  /** `LeftRun.generation` on screen. */
  generation: number,
};

/** The owner looked at what the Lead answered to these questions. It decides nothing. */
export type LookedAt = {
  requestId: string,
  questions: Array<string>,
};

export type MadeBy = {
  artifactId: string,
  /** How that artifact is called now. */
  artifact: string,
  /** How the action was called then. */
  action: string,
};

/**
 * - `refreshed`: the Lead begins anew. No later run gets what stands above, except what still has
 * no answer.
 * - `changed`: the owner chose another Lead, or none.
 */
export type MarkKind = "refreshed" | "changed";

/** Who may open a pull request of a project. The start is only the owner. */
export type MayCreate = {
  /** `MayCreateNow.number`, and 0 if it is only the owner. Send it back. */
  number: number,
  /**
   * Each choice of `who`, `draft` and `words` with the whole sentence for it. Empty if nobody else
   * can have the right, and `why` says why.
   */
  choices: Array<CreateChoice>,
  now?: MayCreateNow,
  why?: string,
};

export type MayCreateNow = {
  /** The mark kept with this right, for comparison with CreateChoice.shown. */
  shown: string,
  number: number,
  who: WhoMay,
  draft: boolean,
  words: boolean,
  says: string,
  by: string,
  at: string,
  /** Why it does nothing now. */
  rests?: string,
  kept?: KeptForPerson,
};

/** What the owner can allow with the approval of a design. Empty if no pull request comes of it. */
export type MayDraft = {
  kept?: KeptForPerson,
  /** What Orchard would do. Send it and `shown` back to allow it. */
  says?: string,
  shown?: string,
  /** Why nobody can allow it here. */
  why?: string,
  /** Orchard opens one by itself in this project anyway, once the owner accepted the work. */
  afterYes?: boolean,
};

export type Measured = {
  at: string,
  /** One for each use, also with nothing. */
  uses: Array<StorageUse>,
  /** Something could not be read, so it is more than this. */
  isShort: boolean,
  /** The largest first. */
  clearable: Array<Clearable>,
};

/**
 * What an outcome and a design say about Money, Permissions, Personal data and Release. It is
 * shown and decides nothing.
 */
export type Mentions = {
  /** Something stands under these headings. */
  under: Array<string>,
  /** These words stand somewhere, in a text whose headings nobody can tell for certain. */
  somewhere: Array<string>,
  /**
   * Nobody can tell the headings for certain, so one can say something that is in neither
   * list. Also without this, two empty lists do not mean that it says nothing.
   */
  unclear: boolean,
};

/** What stops every merge of this one, also one that the owner taps. `KindAction.rests` says it too. */
export type MergeHold = {
  /** Nobody can tell now whether somebody holds it where it is. Nothing merges then. */
  unknown: boolean,
  /**
   * It can still be merged: its source does that by itself now, or Orchard asked for it, also at an
   * earlier version. No hold in Orchard stops that any more.
   */
  underWay: boolean,
  /** The owner took back the result sent as this commit. Only their own tap can merge it. */
  takenBack?: string,
  /** A rule can merge this once every hold is gone. */
  byItself?: boolean,
  /** What can merge by itself if the owner releases the hold, across the whole address. */
  afterHold?: string,
  /** The address that reported a queue entry, which can be different from this card. */
  stopAt?: string,
  /** The owner set it in Orchard. */
  own?: OwnHold,
  /**
   * What holds it where it is and who set that, in words of others, or which other artifact in
   * Orchard knows of a hold on the same change. Empty if its kind does not say.
   */
  there?: string,
};

export type MergeOffer = {
  taskId: string,
  number: number,
  waiting?: string,
  notice?: string,
  withdraw?: number,
  reviews?: Array<MergeReviewStep>,
};

/** Only from opening this change, never from its summary. */
export type MergeReview = {
  number: number,
  taskId: string,
  resultId: string,
  design: number,
  summary: string,
  repository: string,
  account: string,
  head: string,
  base: string,
  tip: string,
  method: string,
  changes: Changes,
  evidence: Array<Evidence>,
  gaps: Array<string>,
  accepted: boolean,
  withoutChecks: boolean,
  acceptance: string,
  checks: string,
  reviews: string,
  conditions: string,
  hold?: string,
  shown?: string,
};

export type MergeReviewStep = {
  id: string,
  name: string,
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
  /** The request that sent these words, on the owner's page. Absent for older messages. */
  receipt?: string,
  /**
   * How a check ended that a phase still has to hear of. Only the owner's page gets it, which
   * names no commit. `text` is for agents and does.
   */
  check?: CheckNews,
  /** Only for a note, and only on the owner's page. */
  fate?: Fate,
  /** The ID that a note had before the owner gave it other words. Only on the owner's page. */
  first?: string,
  /**
   * A note from before the current approval, or before earlier work was reopened. Where it differs,
   * the approved design counts. Only on the owner's page. For an agent, `text` says it.
   */
  outdated?: boolean,
  /** The agent at work has it, so it is not on its way any more. Only on the owner's page. */
  hasIt?: boolean,
};

/** `artifact` is news of a linked artifact, in the words of its kind and of others. */
export type MessageKind = "decision" | "interpretation" | "note" | "check" | "design" | "question" | "artifact";

export type Model = {
  name: string,
  /** It worked. Otherwise the tool was only asked for it. */
  answered: boolean,
};

/** What an account's tool says about its models. Orchard keeps no list of its own. */
export type Models = {
  /** In the tool's order. Empty if nobody knows, and then `why` says so. */
  models: Array<OfferedModel>,
  why?: string,
};

/** Its fields are as in `Answer`. */
export type MoreAnswer = {
  questionId: string,
  version: number,
  publication: number,
  wording?: number,
  responseId?: string,
  note?: string,
};

export type MoveRollout = {
  requestId: string,
  does: RolloutDoes,
  /** `Rollout.asks.id` on screen, for a yes. */
  asks?: string,
  /** `Rollout.shown`, for each but `pause` and `off`, which count from an old page as well. */
  shown?: string,
};

/** Tasks go only into an open initiative, and only out of an open one. */
export type MoveTask = {
  requestId: string,
  /** The initiative on screen. Absent if the task had none. */
  was?: string,
  /** Absent for none. */
  initiativeId?: string,
};

export type NamedChange = {
  name: string,
  title: string,
  /** What becomes of it, in a word or two of Orchard's. */
  says: string,
  /** The change that is there already. Absent for a new one. */
  id?: string,
  /** The title of the one that has to be merged before it. */
  standsOn?: string,
  /** Somebody works on it anew: it is new or comes back. A yes to start counts for its steps too. */
  anew?: boolean,
  /** Steps already accepted on a change that comes back. Its other steps can start again. */
  acceptedSteps?: Array<string>,
  /** It was merged already, so nothing more is built for it. */
  merged?: boolean,
};

export type NamedChanges = {
  /** In the order of the design. */
  changes: Array<NamedChange>,
  /** Those that are there and that this version does not have. */
  out: Array<ChangeOut>,
  /** What else starts if the owner gives permission with this approval. */
  ifStarts?: string,
  /** Why Orchard cannot read the list. The design cannot be approved like this. */
  wrong?: string,
};

/** Such as `Test`, `“passed”` and `failed`. */
export type NeededHere = {
  title: string,
  needs: string,
  /** Absent if nobody knows it now. */
  is?: string,
};

/** Ends it. What waits only for that goes on only if it is in `lets`, and the rest needs its own tap. */
export type NeedsNoPerson = {
  requestId: string,
  /** `KeptHere.number` */
  number: number,
  /** Each `WouldGoOn` on screen. */
  shown: Array<ThenShown>,
  /** Those of them that the owner lets go on. */
  lets: Array<ThenShown>,
};

/** One thing that Orchard can do without a tap, at the space, a project or an initiative. */
export type NeedsPerson = {
  action: KeptAction,
  /** Such as "Merge a pull request". */
  title: string,
  /** The owner said at this very place that it always needs a person. */
  here?: KeptHere,
  /** A wider place says so already, and this one cannot give it back. */
  above?: KeptForPerson,
};

export type NewAim = {
  name: string,
  goal: string,
  reachedWhen: string,
  wantedBy?: string,
};

/** A path where nothing is, for a new project. It is made only by the tap that sends it. */
export type NewFolder = {
  path: string,
};

export type NewInitiative = {
  requestId: string,
  name: string,
  goal: string,
  reachedWhen: string,
  /** A day such as 2027-01-30. */
  wantedBy?: string,
};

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
  howToTry?: HowToTry,
};

export type NewRevision = {
  requestId: string,
  text: string,
  /** The revision on screen when editing started. */
  after: number,
  /** Present for a design in a task that has [`Designing`]. Otherwise this is a brief. */
  isDesign?: boolean,
  /** With `isDesign`: `Designing.accepted.number` when the owner began to write. */
  accepted?: number,
};

export type NewTask = {
  requestId: string,
  title: string,
  outcome: string,
  workflow: string,
  /** `Workflow.fingerprint` as it was on screen. */
  fingerprint: string,
  design: string,
  /** The draft of a connected tool that it was made of. It ends with this. */
  draft?: number,
  /**
   * The thread that they had beside it. It stays, and the task says that it came from there.
   * Not together with a draft.
   */
  thread?: string,
  /** An open one of the project, to which it then belongs. */
  initiative?: string,
};

export type NewWait = {
  on: string,
  step: StepKind,
  /** The name of the phase, if `step` is one. */
  phase?: string,
  until: Point,
  why?: string,
};

/** What became free, waits again or will never come. Told once. */
export type NewsLine = {
  n: number,
  at: string,
  text: string,
  /** The tasks that it names. */
  tasks: Array<string>,
};

/**
 * - `held`: words of others. The owner has to send it, or to choose who wrote it.
 * - `waiting`: the next agent of the task gets it.
 * - `given`: an agent got it and did not say yet that it dealt with it.
 * - `settled`: an agent dealt with it.
 * - `dismissed`: the owner said that nobody needs it.
 */
export type NewsState = "held" | "waiting" | "given" | "settled" | "dismissed";

/**
 * - `goes_on`: by itself, as soon as nothing is in the way of it.
 * - `taps`: the owner starts it at the account that they chose for this.
 * - `asks`: the owner decides, whatever they chose. `says` has the reason.
 */
export type NextAtLimit = "goes_on" | "taps" | "asks";

export type NextTry = {
  is: TryStep,
  /** In a sentence. For `owner` it says why Orchard does not try again. */
  says: string,
};

export type NotPassed = {
  name: string,
  state: CheckState,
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
  /**
   * True if the worker at work ends now and goes on with this first. Refused if it cannot, and then it
   * works on and nothing is written down.
   */
  interrupt?: boolean,
  /**
   * True if the worker at work is told that this waits, and goes on. Refused if it cannot be told, and
   * then nothing is written down. Not together with `interrupt`.
   */
  steer?: boolean,
};

/** `between` is not good, and not as bad as its limit. */
export type NumberIs = "good" | "between" | "crossed" | "unknown";

export type OffStep = {
  id: string,
  name: string,
  /** How many of `Task.phases` come before it. */
  after: number,
  /** The newest worker that it had while it was on, or 0. */
  generation: number,
  readOnly: boolean,
  sharesAgent?: boolean,
  partOf?: string,
  /** Only if the task has several changes, see `TaskChange.id`. */
  changeId?: string,
};

export type OfferedModel = {
  /** What a run asks for. */
  name: string,
  /** What people call it. */
  title?: string,
  /** The full name that `name` stands for at the moment. */
  standsFor?: string,
  /**
   * How hard it can think, from little to much, in the tool's words. Absent if nobody knows,
   * and empty if there is nothing to choose.
   */
  efforts?: Array<string>,
  /** The tool takes this one if nobody asks for one. Absent if nobody knows. */
  isDefault?: boolean,
};

export type OlderChecks = {
  taskId: string,
  title: string,
  /** These count for the task, and not `Project.checks`. */
  checks: Array<CheckCommand>,
};

export type OneFolder = {
  name: string,
  path: string,
  isRepository: boolean,
};

/**
 * Why no question and no result ever reaches a Lead by itself, until the owner changes that.
 * - `plan`: the terms of its Claude plan. Only another account helps.
 * - `spent`: the account's budget is used up.
 * - `no_budget`: the owner set none for the account.
 * - `account_asks`: work on the account never starts by itself, as the owner chose.
 * - `lead_asks`: this Lead never starts by itself, as the owner chose.
 * - `check_sign_in`: check the sign-in in the Lead setting.
 */
export type OnlyByTap = "plan" | "spent" | "no_budget" | "account_asks" | "lead_asks" | "check_sign_in";

export type OpenInitiative = {
  requestId: string,
  version: number,
};

export type OpenRequest = {
  taskId: string,
  title: string,
  number: number,
  url: string,
};

/** The owner has the draft before them, so its 30 days begin again. */
export type OpenedDraft = {
  requestId: string,
};

/**
 * A phase or a step of the workflow that is off until the owner switches it on in an approval. No
 * agent gets it while it is off, and nothing waits for it.
 */
export type Optional = {
  part: OptionalPart,
  name: string,
  /** When it is worth having, in the words of the workflow. */
  worth: string,
  /** What it lets an agent do. Orchard works this out from its steps. */
  may: string,
  /** What the newest approval chose. False if there is none. */
  on: boolean,
  /** One of the reviews of this phase. At least one stays on. */
  reviewGroup?: string,
  /** What the design recommends. Absent if nobody said anything. It switches nothing on. */
  advice?: OptionalAdvice,
  /** Why the next approval cannot choose otherwise. */
  fixed?: string,
};

export type OptionalAdvice = {
  on: boolean,
  why: string,
};

/** What a workflow can leave to the owner: all steps of one of its phases, or one step. */
export type OptionalPart = "phase" | "step";

export type Original = {
  goal: string,
  situation: string,
  ask: string,
  safeDefault: string,
  attempts: Array<string>,
  options: Array<HelpOption>,
  recommendation?: string,
};

export type OtherReview = {
  reviewId: string,
  chosen: Array<FindingChosen>,
};

/** What one reviewer says, and nothing that Orchard checked. */
export type OutsideClaim = {
  resultId: string,
  phaseId: string,
  /** The run of that phase which said it. */
  generation: number,
  /** At least one, in the reviewer's words. */
  parts: Array<string>,
};

/** What a text would do. Nothing of it is kept. */
export type OverrideLook = {
  /** Without problems the owner can say yes to it. */
  problems: Array<OverrideProblem>,
  changes: Array<string>,
  /** Tasks for which something would happen at once, without a tap. */
  atOnce: Array<TaskAtOnce>,
};

export type OverrideProblem = {
  /** Such as “Line 6, defaults, actions, merge”. */
  at: string,
  why: string,
};

export type OwnHold = {
  number: number,
  by: string,
  at: string,
  /**
   * The title of the other artifact on which the owner set it, if that is not this one. It is the same
   * change, and the hold ends there. Empty if the project of that one is deleted.
   */
  on?: string,
};

/** How a limit is used, compared with its time, when it was read. It holds up nothing. */
export type Pace = {
  is: PaceIs,
  /** What would be left with even use until it starts again. In whole percent, rounded down. */
  even: number,
  /** When nothing is left at the speed so far, only for `over`. It can have passed since then. */
  runsOut?: string,
};

export type PaceIs = "under" | "on" | "over";

export type Pack = {
  from: PackFrom,
  /** Absolute real path. */
  folder: string,
  name: string,
  version: string,
  description: string,
  skills: Array<Skill>,
  workflows: Array<Workflow>,
};

/** Whose words a pack is made of. `folder` is one that the owner gave with `--packs`. */
export type PackFrom = "orchard" | "bundle" | "folder";

/** What an account that is paid by use goes by, for a tap that lets it start by itself. */
export type PaidByUse = {
  /**
   * Of all settings of the account. If one of them changes, it is another mark, and `starts` is
   * "ask" again. The page never shows it.
   */
  mark: string,
  /** Goes up with each change of `starts` or `mark`, so a tap that comes late changes nothing. */
  number: number,
};

/** Where the frame of a panel gets its file. It has an origin of its own and no network. */
export type PanelAt = {
  address: string,
  /** Another one after its files changed. */
  version: string,
};

export type PartKind = "extension" | "kind" | "connector";

/** From here on nothing in the project starts by itself. */
export type PauseProject = {
  requestId: string,
  /** `Pausing.newest` on screen. */
  newest: number,
  /** The workers on screen, to stop all of them now. Absent lets them finish. */
  stops?: Array<SeenWorker>,
  /** Workers shown waiting for disk space. Absent when none were shown. */
  waits?: Array<SeenWorker>,
};

/**
 * Only the owner's own taps start anything in a paused project. Everything that would ask them
 * waits there, see `Inbox.paused`.
 */
export type Paused = {
  /** A tap that starts work, chooses a task or ends the pause names it. */
  number: number,
  at: string,
  by: string,
  /** The tasks that the owner chose or started since. For them nothing is paused. */
  goesOn: Array<string>,
};

/** What a tap that pauses or that ends the pause would be about now. */
export type Pausing = {
  /** The newest pause, also one that ended, or 0. */
  newest: number,
  /** Every worker in the project, the Lead last. Also one that Orchard still prepares. */
  running: Array<RunsNow>,
  /**
   * What starts right after the project goes on, because it was approved to start by itself
   * and got ready meanwhile. Empty if the project is not paused.
   */
  starts: Array<StartsThen>,
  /**
   * What goes on right after that without an approval, because the news came that its agent waited
   * for, and work may start by itself on its account. Empty if the project is not paused.
   */
  goesOn: Array<GoesOnThen>,
  /** Interrupted sendings that Orchard will try again. Absent when none qualify. */
  sendings?: Array<SendingThen>,
  /** Other work that can go ahead without another tap. */
  actions?: Array<WouldGoOn>,
  /** These still need the owner after Resume. They never count as starts. */
  stoppedRepairs?: Array<StoppedRepair>,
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
  /**
   * The number of the owner's yes that a worker of it works from now, or 0: of
   * `Designing.accepted` if it `designs`, and else of `Design.publication`. Every tap about the
   * phase sends it as `publication`.
   */
  yes: number,
  status: PhaseStatus,
  /** The project's base branch has newer commits than `baseCommit`. */
  baseMoved: boolean,
  /**
   * It began, and now it waits for something in another task. It goes on, and
   * `Task.plan.says` names what is missing.
   */
  wentAhead: boolean,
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
  /**
   * Messages the next or current worker has not handled yet. A check that passed is left out,
   * because nobody has to do anything about it. The worker still hears of it. What somebody
   * said comes before the results of checks.
   */
  waiting: Array<Message>,
  /**
   * What the owner or the Lead said since the last accepted result and a worker marked as
   * handled, oldest first. The brief has it, so the next worker can still read it. What is
   * from before an accepted result does not come back if that is reopened.
   */
  takenUp: Array<Message>,
  /**
   * What the owner chose last for a phase of this name in the project, for each account where
   * they chose anything.
   */
  chosenBefore?: Array<ChosenBefore>,
  blockedBy?: string,
  /**
   * Present if the project's Lead may accept its result, as the owner set it and as the Lead
   * can start now. These have to hold first. Every other result is only the owner's.
   */
  leadAcceptsIf?: Array<AcceptNeed>,
  /**
   * Set if the next worker would start without a merge that this phase waited for, or if
   * nobody can tell. Say it beside Start and Continue.
   */
  startsWithout?: WithoutMerge,
  /** The branch that Orchard adds this phase's accepted work to the owner's repository as. */
  branch?: string,
  /** The exact commit the work started from or would start from. */
  baseCommit?: string,
  /** Why nobody knows what it would start from, and what to do. */
  baseProblem?: string,
  /**
   * The newest commit of the base branch, if Continue can bring it into the work first. Never
   * do that without asking. Absent for a phase that builds on another one, that only reads or
   * that cannot be continued now.
   */
  newerBase?: string,
  /** Absent if no answer lets it go on by itself, and once it did. */
  goesOn?: GoesOn,
  /** Absent as well once another run began, or if the phase waits for something else. */
  afterLimit?: AfterLimit,
  /**
   * When the limit resets that its last run ended at. Until then Orchard does not ask the owner
   * to go on, but they can.
   */
  asksAt?: string,
  /** Present if the limit no longer holds this step and only the owner lets it go on. */
  limitIsOver?: boolean,
  /** Absent if Orchard never sent it back and does not consider that now. */
  tries?: Tries,
  run?: Run,
  /** Present if it is the independent review of what earlier phases changed. */
  review?: boolean,
  save?: Save,
  result?: PhaseResult,
  /**
   * Whether the owner's repository has `branch` with the accepted result. Absent before one
   * is.
   */
  delivery?: Delivery,
  /** Set while a new worker cannot start, in plain words. */
  handoffBlocked?: string,
  waitsFor?: PhaseWait,
  /** See [`WorkflowPhase`]. Steps that follow each other with one name are one phase of the task. */
  partOf?: string,
  sharesAgent?: boolean,
  designs?: boolean,
  /**
   * The run whose agent goes on here, with the model that it had, unless the owner chooses another
   * account or model. Its tool can still refuse, and then a new one takes over. Also there while the
   * step has to wait for the one before. Absent once it is done, and if it is known that a new one begins.
   * Some reasons show only at the start, such as a conversation that is too long, or another person
   * signed in since.
   */
  sameAgent?: RunOfTask,
};

export type PhaseLine = {
  id: string,
  name: string,
  status: PhaseStatus,
  /** `TaskChange.id` of the one that it builds, if its task has several. */
  changeId?: string,
  /**
   * Why its worker has not begun yet: the disk has too little room. One sentence of Orchard's,
   * with the numbers. It begins by itself, and Stop ends the wait.
   */
  noRoom?: string,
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
  /** Present if the owner lets the Lead accept such results and Orchard looked at this one. */
  offer?: LeadOffer,
  /**
   * Present if the owner lets the checks accept such results and Orchard looks at this one before
   * the owner has to. They may decide it in any case.
   */
  checksFirst?: boolean,
  /** Why the owner has it although they let the checks accept such results. */
  checksLeft?: string,
  /** Changed tests recognized by name on a step the checks left to the owner. */
  testsTouched?: Array<string>,
  /** Other changed files the checks may use. */
  checksTouched?: Array<string>,
  /**
   * What the checks of the pull request come to, if the owner's yes counts them. Once the checks
   * accepted it, only which of those did not run.
   */
  requestChecks?: RequestChecks,
  /** Orchard could only name part of what the checks might use. */
  filesIncomplete?: boolean,
  /** Orchard could read the change, but not tell which files a check uses. */
  checkUncertain?: boolean,
  /** Absent once it is decided, and if its phase changed no files. */
  testIt?: TestIt,
  /** Present if its phase is the independent review. */
  review?: Reviewed,
  /**
   * What reviews of exactly this commit say is outside the approved design, oldest first. One that
   * went back or was replaced still counts. Absent if none says so.
   */
  outside?: Array<OutsideClaim>,
  /** What a review found, the heaviest first. Absent if it has no such list. */
  findings?: Array<Finding>,
  /**
   * Whether somebody wrote to its agents outside of Orchard. Absent if nobody did, and if
   * Orchard ran them itself. It blocks nothing.
   */
  steered?: Steered,
};

/**
 * Shown in the Inbox and beside every phase. Worked out by the Host from facts.
 * - `blocked`: its design is not approved, an earlier phase is not done, or it waits for
 * another task. See `blockedBy`.
 * - `ready`: can be started.
 * - `asks`: an open question. See `Task.requests`.
 * - `stopped`: the worker ended without a result or a question.
 * - `continue`: an answer, a note or a new design waits for the next worker.
 * - `result`: a result waits for the owner.
 * - `left_out`: the owner went on without it. See `Task.leftOut`.
 * - `waits`: its agent ended its run to wait for news of an artifact. See `Phase.waitsFor`.
 */
export type PhaseStatus = "blocked" | "ready" | "working" | "asks" | "stopped" | "continue" | "result" | "done" | "left_out" | "waits";

/** An agent ended its run to wait for news. Absent once another run began. */
export type PhaseWait = {
  on: Array<WaitsOn>,
  since: string,
  /** It ends then in any case. */
  until: string,
  /** News came, and the wait ends then if no more comes. */
  endsAt?: string,
  /** The wait has ended. One sentence of Orchard's why, such as that the artifact is gone. */
  ended?: string,
  /** Why no agent starts by itself now. Then the owner continues the phase. */
  needsTap?: string,
};

/** Whether the change without the flag runs at a place. `taken_back` ran there once. */
export type PlaceIs = "runs" | "not_yet" | "taken_back" | "unknown";

export type PlanLogs = {
  artifactId: string,
  title: string,
  /** Each account, also one that cannot do it. */
  agents: Array<LogAgent>,
};

export type PlannedAgent = {
  phaseId: string,
  accountId: string,
  same?: boolean,
  asks?: Asks,
};

/** In the order in which a task reaches them. */
export type Point = "design_approved" | "accepted" | "merged" | "flag_some" | "flag_everyone" | "done";

/**
 * - `unknown`: nobody who can be read says so. A step waits for it all the same.
 * - `dropped`: it will not happen, because that task was dropped.
 * - `no_flag`: that task has no flag, so it never has this point.
 */
export type PointRead = "reached" | "not_yet" | "unknown" | "dropped" | "no_flag";

export type Preparing = {
  /** The path of the lock file. A name from the repository, so inert text. */
  file: string,
  tool: string,
  /** For a terminal of the owner, in their own copy. */
  command: string,
  /** An example of a check that uses those downloads: a program and its arguments. */
  check: Array<string>,
};

/**
 * A result that the owner tries in their browser. It proves nothing, and Orchard forgets it when
 * it stops.
 */
export type Preview = {
  id: string,
  projectId: string,
  /** The name of the project. */
  project: string,
  taskId: string,
  /** Of the task. */
  title: string,
  phaseId: string,
  resultId: string,
  commit: string,
  howToTry: HowToTry,
  state: PreviewState,
  /** Only while it is open. Open it in a tab of its own, without `opener`. */
  address?: string,
  /** Why it ended, in plain words. */
  why?: string,
  /** The end of what it printed so far, at most a few seconds old while it runs. */
  output?: string,
};

/**
 * - `starting`: there is no link yet, or Orchard has to look again whose program answers.
 * - `open`: `address` leads to the page.
 * - `stopping`: Orchard ends its programs and removes its copy.
 * - `ended`: nothing of it runs any more, unless `why` says so.
 */
export type PreviewState = "starting" | "open" | "stopping" | "ended";

export type Priority = "low" | "normal" | "high" | "urgent";

/** Who says what a priority is. `nobody` means that it is the normal one. */
export type PriorityFrom = "own" | "initiative" | "project" | "nobody";

/**
 * `outdated` means that what was on screen is no longer current.
 * `busy` means that the same can work in a moment.
 */
export type Problem = "signed_out" | "forbidden" | "not_found" | "invalid" | "outdated" | "blocked" | "busy" | "failed";

export type Project = {
  id: string,
  name: string,
  identity: ProjectIdentity,
  /** The keys that it had before. They still find its tasks. */
  earlierKeys: Array<string>,
  priority: Ranked,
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
  /**
   * Changes with the base branch and with the branch outside. Only to be sent back with a tap that
   * lets work start later.
   */
  startsFrom: string,
  /** Where its work goes outside of this computer. Absent means nowhere. */
  upstream?: Upstream,
  /** Absent if the owner did not say how. */
  howToTry?: HowToTry,
  /** Only if the owner did not say how, and a worker did. */
  proposedToTry?: ProposedToTry,
  /** Absolute path of the folder whose downloads every check gets. It may not be there yet. */
  prepared?: string,
  /** Absent means every question goes to the owner. */
  lead?: Lead,
  /**
   * What new work in the project runs on unless its task or its phase had another one. It is
   * only a proposal: each tap still names its own. Absent if the owner chose none yet.
   */
  agent?: Agent,
  /**
   * Tasks under way that keep the checks from their first approval, because the
   * project's changed since. Absent if there are none.
   */
  olderChecks?: Array<OlderChecks>,
  /** Absent if it is not paused. */
  paused?: Paused,
  /**
   * The names of the checks that never passed or failed, neither for a task nor when the
   * owner tried them. Orchard forgets what was tried when it stops. Absent if there are none.
   */
  unseenChecks?: Array<string>,
  /**
   * The one check that runs in the project now. Those of its other tasks wait for it. Absent
   * if none runs.
   */
  runningCheck?: RunningCheck,
};

/** The pictures that Orchard draws for a project. None of them says anything about a state. */
export type ProjectIcon = "box" | "rocket" | "globe" | "bolt" | "shield" | "mountain" | "card" | "flask" | "leaf" | "book" | "wrench" | "chart" | "star" | "compass" | "terminal" | "heart" | "camera" | "music" | "home" | "folder";

/** How a project looks and what its tasks are called. It says nothing about the state of anything. */
export type ProjectIdentity = {
  icon: ProjectIcon,
  /** Exactly one, shown in the place of the icon. */
  emoji?: string,
  /** `#rrggbb`. It may be hard to see on some theme, so a page adapts it. */
  color: string,
  /** 2 to 4 of A to Z and 0 to 9, starting with a letter. Its tasks are called by it, such as `RGW-14`. */
  key: string,
};

/**
 * New tasks that the Lead proposes. The owner accepts them with one tap, without those that they leave
 * out, or declines all.
 */
export type Proposal = {
  number: number,
  projectId: string,
  /** The account that the Lead ran on. */
  accountId: string,
  at: string,
  state: ProposalState,
  why: string,
  tasks: Array<ProposalLine>,
  /** They will test each line with `approves`, so accepting the list approves them too. */
  checks: Array<CheckCommand>,
  /** The project's base branch and the flags that lines wait for, both as they are now. */
  base: string,
  flags: Array<AwaitedFlag>,
  /**
   * What the owner gave the Lead and the list can be made of. A line whose `design` is another one
   * was perhaps worded anew by the Lead.
   */
  drafts: Array<ProposalDraft>,
  /** The owner's message that it is for. Only a newer list for the same one takes its place. */
  message?: ListFor,
  decision?: ProposalDecision,
};

/** Who decided about a list, and what allowed them to. */
export type ProposalDecision = {
  /** The person. */
  by: string,
  /** Their role, `owner`. */
  role: string,
  /** `own_tap`. */
  permission: string,
  at: string,
};

export type ProposalDraft = {
  number: number,
  tool: string,
  title: string,
  outcome: string,
  /** It came with another message than the one that the list is for. */
  earlier: boolean,
  /** Absent if the tool wrote none. */
  design?: string,
};

export type ProposalLine = {
  /** Its name inside the list. */
  key: string,
  title: string,
  outcome: string,
  workflow: ProposalWorkflow,
  /** Markdown. */
  design: string,
  /** Accepting the list approves this design too, or accepts this brief. Otherwise it becomes a draft. */
  approves: boolean,
  waits: Array<ProposalWait>,
  limits?: ActionComparison,
  /**
   * Present if `design` is a brief. Then the tap lets only an agent design, and `starts` has only
   * steps for that.
   */
  isBrief?: boolean,
  initiativeId?: string,
  flag?: string,
  /** Absent if it takes that of its initiative or project. */
  priority?: Priority,
  /**
   * While the list is open, what the tap can let start, and absent if it does not approve the
   * design. Once the list is accepted, what the owner let start, and absent for a line that asks
   * them first.
   */
  starts?: ProposalStarts,
  /** The task that it became. Absent in an accepted list if the owner left it out. */
  taskId?: string,
  /** The thread that the Lead made it of. The Host lets it name only one that it was given. */
  cameFrom?: CameFrom,
  /** See `Design.untouched`. */
  untouched?: Untouched,
  /**
   * The number of the draft of a connected tool that `design` is, word for word. The Host says so,
   * not the Lead.
   */
  draft?: number,
  /**
   * What the workflow leaves to the owner, with what the design recommends. Absent if that is
   * nothing.
   */
  optional?: Array<Optional>,
};

/** The owner chooses the account, or that the line asks them first. */
export type ProposalStarts = {
  /**
   * By name: those that the Lead named, or else all of them, as far as the design wants them on. The
   * Host decides that, and a tap says nothing about it. One that the owner leaves off never starts.
   */
  phases: Array<string>,
  suggestedModels?: Array<SuggestedModel>,
  /** Once accepted, the owner's exceptions. Here phaseId is the step name, as in the tap. */
  agents?: Array<PlannedAgent>,
  /**
   * The one that the Lead suggests. Absent if it suggests none, so it is the usual one of the
   * project. Once the list is accepted, the one that the owner took.
   */
  accountId?: string,
};

/** `open` waits for the owner. A newer list of the Lead takes its place. */
export type ProposalState = "open" | "accepted" | "declined";

export type ProposalWait = {
  /** The whole sentence is Orchard's. It also says so if this is reached. */
  says: string,
  why: string,
  /**
   * It holds nothing back any more, or the tap that accepts the list ends it. So a phase that waits
   * for nothing else can start right after the tap.
   */
  reached: boolean,
  /** What the other task has to reach. */
  until: Point,
  /** The other task if it exists already. */
  on?: string,
  /** The other line of the list. */
  onNew?: string,
};

/** Two packs can each have a workflow with the same name, so the name alone says too little. */
export type ProposalWorkflow = {
  id: string,
  /** The name that a person reads. */
  name: string,
  pack: string,
  /** As they were when the Lead sent the list. The tap is refused if they are others now. */
  phases: Array<WorkflowPhase>,
  version?: string,
  stale?: string,
  /** The Lead may accept these steps if started by hand, including those already underway. */
  leadByHand?: Array<string>,
  /** The checks may accept these steps if this approval starts both the step and its successor. */
  checksTogether?: Array<string>,
  /** Absent if the pack is not there any more. */
  packFrom?: PackFrom,
};

/** A worker's words about trying its result. Nothing runs it until the owner takes it over. */
export type ProposedToTry = {
  howToTry: HowToTry,
  taskId: string,
  title: string,
};

export type Publication = {
  number: number,
  revision: number,
  by: string,
  at: string,
};

/**
 * All that a pull request for a finished task would send, before anything is sent. If
 * something speaks against it, the answer is a refusal that says what.
 */
export type PullRequest = {
  /** Send it back as it is. If anything of it changed, the tap is refused. */
  sends: Sends,
  /**
   * The newest commit of the branch that it is for. A newer one refuses nothing, because the
   * same would be sent.
   */
  baseCommit: string,
  /** When Orchard read that commit. */
  baseReadAt: string,
  changes: Changes,
  /**
   * What the owner can change before it is sent. In a text of its own Orchard broke words apart
   * that would do something on GitHub, and in one of the owner it breaks none.
   */
  title: string,
  text: string,
  /**
   * Branches that can still be there from earlier ones, once this one takes their place.
   * Orchard removes none.
   */
  leaves: Array<LeftBranch>,
  /**
   * What one reads now at the pull request that it goes onto. This tap does not change it, so
   * say that the owner should look if it still fits.
   */
  stays?: StaysThere,
  /**
   * How the kind in `sends.becomes` opens it, with everything that the owner changed about that
   * for this place. What is `fixed` there is so in `title`, `text` and `draft`, and nobody can
   * change it. Absent if GitHub's program `gh` opens it, or if it is open already.
   */
  create?: KindAction,
  /** Begin with "As a draft". */
  draft?: boolean,
  /** Why this title cannot be sent as it is. */
  titleProblem?: string,
  /** What words in this text would do on GitHub, such as call somebody. */
  textDoes?: string,
  /**
   * What somebody else wants to open for this work. `title`, `text` and `draft` are theirs then, as
   * far as they said something, and no word of them does anything on GitHub.
   */
  wish?: WishToSend,
  /**
   * The one that was sent before: one that did not get to the end and that this one would
   * replace, or one that was opened and that this one comes after. Send it back too.
   */
  instead?: SendingShown,
  /**
   * GitHub takes the files in `programs` only from some sign-ins, and did not say whether
   * from this one. If not, sending fails.
   */
  programsUnsure?: boolean,
  /**
   * Something of this task was merged before, and others changed the same lines since. So
   * nobody can tell whether all of it is still there. Say it before the tap.
   */
  mergedUnsure?: boolean,
  /**
   * The files in which this does not fit together with `base_commit`, so that somebody has to
   * decide what becomes of them before a merge. It refuses nothing. Absent if git could not
   * tell, or not in time: then nobody knows.
   */
  conflicts?: Array<string>,
};

/**
 * The owner settles a thread, snoozes it or takes it back. It starts, stops and deletes nothing, and
 * nothing starts once the time is over.
 */
export type PutAway = {
  requestId: string,
  away: boolean,
  /**
   * Only with `away`: it comes back then, in milliseconds since 1970. That is at most a year from
   * now. Without it the thread is settled.
   */
  until?: number,
  /**
   * What was on screen: `Thread.newest`, the generation of its newest run, and whether that was at
   * work. A run can end without a message, so the last message alone does not say it. A later
   * message brings a thread back by itself.
   */
  newest: number,
  generation: number,
  working: boolean,
};

/** Takes one off the page that is out of date. It decides nothing. */
export type PutWishAway = {
  requestId: string,
  wish: string,
};

/** Which model a run had. Both are absent if nobody knows. */
export type Ran = {
  /** What it was asked for. */
  asks?: Asks,
  /** As in `Run`. */
  models?: Array<Model>,
};

/** A task has its initiative's, and that has its project's, unless it says its own. */
export type Ranked = {
  level: Priority,
  from: PriorityFrom,
};

export type ReadAt = {
  /** The one that the folder stood on when the run started. */
  branch: string,
  commit: string,
};

export type ReadChange = {
  name: string,
  id?: string,
  merged?: boolean,
};

export type ReadChangeOut = {
  id: string,
  pullRequest?: number,
  unfinished?: boolean,
};

export type ReadChanges = {
  named: Array<ReadChange>,
  out: Array<ReadChangeOut>,
  /**
   * The `leftOut.id` of each of `Task.changes` that this design names and that is not merged. This ends
   * them.
   */
  leftOut: Array<string>,
};

/**
 * One flag of a design, as the owner read it before the yes: `RolloutPlan.says`, `.shown` and
 * `.before`.
 */
export type ReadPlan = {
  says: string,
  shown: string,
  before?: string,
  /** Who reads the logs, if the plan has `logs`. */
  reader?: Agent,
};

/**
 * A connected tool: any tool that the owner lets read what needs them and how every project
 * stands. It can change nothing, and leaves drafts only if the owner allows that too. Whoever can
 * read the file that `command` names can do the same.
 */
export type Reader = {
  id: string,
  name: string,
  allowedAt: string,
  /** What its tool starts: a program and its arguments, for no shell. */
  command: Array<string>,
  /**
   * Its file has no credential that counts, because Orchard could not write it at its last
   * start or somebody changed it. It reads nothing until the owner connects it again.
   */
  cutOff: boolean,
  /** The owner lets it leave drafts of new tasks. */
  mayDraft: boolean,
  /** Goes up with each tap about that. Send it back with the next one. */
  choice: number,
  /** How many of its drafts wait for the owner. Taking the tool back throws them away. */
  drafts: number,
  /** Absent if it did not read since Orchard started. Nobody writes that down. */
  lastUsedAt?: string,
};

/**
 * Another Lead begins fresh. The messages stay for the owner. Nothing starts, and
 * what has no answer waits for the next run.
 */
export type RefreshLead = {
  requestId: string,
  /** As in `WriteToLead`. If it is at work, this stops it. */
  generation: number,
  working: boolean,
  newest: number,
  mark?: number,
};

/**
 * Any refusal. Nothing changed, unless `message` says that something did. Show it, then load the
 * state again.
 */
export type Refusal = {
  error: Problem,
  message: string,
  /** It is in the way that the owner archived this project. It can be brought back. */
  archivedProject?: string,
  /** From the transaction that refused an archive, even when its preflight was clear. */
  archiveBlocked?: ArchiveBlocked,
};

/** A folder that the owner gave, of which nothing counts. */
export type Refused = {
  what: FolderKind,
  folder: string,
  /** One sentence or two that say what to do. */
  why: string,
};

/** The kind is as its maker made it again. */
export type RemoveOverride = {
  requestId: string,
  /** `KindOverride.number` on screen. */
  after: number,
  /** `Kind.shown` on screen. */
  files: string,
};

/** Changes just the name, independently of executable settings. */
export type RenameProject = {
  requestId: string,
  name: string,
  was: string,
};

/** Lets the project's present checks count for a task that keeps older ones. */
export type RenewChecks = {
  requestId: string,
  /** `Project.checks` as on screen. */
  checks: Array<CheckCommand>,
  /** The number of the continuing approval if the owner ticked the choice again. */
  acceptUnder?: number,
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
  /**
   * The completed initiative that this opens again. Absent if its initiative is open or it
   * has none.
   */
  opens?: SeenInitiative,
  /** `Task.leftOut.id`, which this ends. */
  leftOut?: string,
  /** The newest design on screen. Only for a step that designs. */
  design?: SeenDesign,
  note: string,
  /** What the owner chose for the findings of the newest review of this phase's change. */
  findings?: SendFindings,
  /** With the same tap: the phase goes on once, as soon as it can. Absent only opens it. */
  continues?: Continues,
};

/** Where a folder's branches really are. A `.git` file or link can name any repository. */
export type Repository = {
  /** Absolute real path. */
  git: string,
  /** If not, the owner has to confirm `git` before the folder is connected. */
  inside: boolean,
  /**
   * The checks that fit to what stands at the top of the folder. Orchard only read that, so
   * they count from when the owner takes them.
   */
  checks: Array<CheckCommand>,
  /**
   * The names of its branches to choose from, without Orchard's own. At most 1000, and none if
   * they cannot be told. So one that is missing here can exist all the same.
   */
  branches: Array<string>,
  /** How a result can be tried there, found the same way. */
  howToTry?: HowToTry,
  /** The branch the folder stands on. Absent if it stands on none, or if that cannot be told. */
  branch?: string,
  /** The newest commit of that branch. Absent if it has none yet, or if that cannot be told. */
  commit?: string,
};

export type RequestChecks = {
  says: string,
  /** Present if nothing about them has to be read before a yes. */
  passed?: boolean,
};

/**
 * The last phases of a change, if each of them only reads and nobody works on one or waits for an
 * answer about it. Send it back as it is to go on without them.
 */
export type Rest = {
  /** The approval it is for. */
  publication: number,
  /** The accepted result that is then the one of the whole change. */
  resultId: string,
  phaseIds: Array<string>,
  /** The newest `LeftOut.id` of the change, also if the owner took it back. */
  last?: string,
};

/** `RulesRest` with the IDs of its `then`. */
export type RestShown = {
  taskId: string,
  since: number,
  then: Array<string>,
};

export type ResultDecision = {
  requestId: string,
  resultId: string,
  commit: string,
  publication: number,
  /** Every required check and its state as shown. "outdated" if any of them differs now. */
  checks: Array<SeenCheck>,
  /** Whether this tap finishes the change, even when it sends nothing. */
  finishes?: boolean,
  /** The effects of this choice on the final result. Absent means none. */
  effects?: Array<AcceptanceFact>,
  /** Needed to accept while a check failed, is missing or is still running. */
  despiteChecks?: boolean,
  decision: Verdict,
  /** If it goes back: what the owner chose for the findings of its newest review. */
  findings?: SendFindings,
  /** What should change, if it goes back. If it is accepted, what the owner tested themselves. */
  note?: string,
  /**
   * With the same tap that sends it back: the phase goes on once, as soon as it can. Absent
   * only records the note.
   */
  continues?: Continues,
  /**
   * With the same tap that accepts it: a pull request. Refused, and nothing is accepted, if
   * it would not be exactly what `GET /api/tasks/:id/pull-request?result=` said before.
   */
  sends?: SendsThen,
};

export type ResultVerdict = "accepted" | "sent_back";

/** The pull request that a task reviews, as it was when the owner started it. */
export type Review = {
  host: string,
  id: VersionOf,
  /** The commit. The whole task is about exactly this one. */
  version: string,
  base: string,
  link: string,
  readAt: string,
  whose: Whose,
  /** The names of the checks that run its code. */
  checks: Array<string>,
  author?: string,
  copy?: string,
  /** The task that reviewed it before. */
  follows?: string,
};

/** One thread on a line of the pull request this task sent, in the order people spoke. */
export type ReviewConversation = {
  id: string,
  resolved: boolean,
  outdated: boolean,
  partial: boolean,
  comments: Array<ArtifactEntry>,
  /** The file and line may still be known when all comments are missing. */
  place?: string,
  /** The latest assessment that belongs to this task and conversation. */
  assessment?: string,
  /** Why this conversation needs the owner. Closed work never asks. */
  needsOwner?: string,
  /** A confirmed reply, independent of the source's resolution. */
  answered?: boolean,
};

/** The same words twice. Orchard's own link to the line stands only in `text`. */
export type ReviewPart = {
  /** For the owner to read before they choose it. */
  read: string,
  /** What goes into the text. */
  text: string,
};

export type ReviewRepair = {
  acceptedAt: string,
  owner: boolean,
  head: string,
  attempt: number,
  writer: string,
  request: string,
  state: string,
  why?: string,
  earlier?: EarlierRepairResult,
  draft?: string,
};

/**
 * Whether a change stayed inside the design that the owner approved.
 * - `unknown`: the reviewer did not say, or it was before they were asked. That is no yes.
 */
export type ReviewScope = "inside" | "outside" | "unknown";

/**
 * What the owner can copy from an accepted review to its pull request. Orchard sends none of it.
 * Each part is Markdown in which no word of the reviewer does anything on GitHub.
 */
export type ReviewText = {
  /** Which commit it is about, and what the review says. */
  start: string,
  /**
   * The summary, each finding with the heaviest first, and what could not be checked. If
   * `Review.whose` is `others_copy`, the owner chooses each one.
   */
  parts: Array<ReviewPart>,
  /** That a model wrote it. */
  end: string,
};

export type ReviewThen = {
  resultId: string,
  word: ReviewWord,
};

/**
 * - `clear`: nothing has to be repaired before going on.
 * - `findings`: something has to be, or could not be checked. `gaps` and `findings` name each one.
 */
export type ReviewWord = "clear" | "findings";

/** What one worker says, and never a check that passed. So show who said it. */
export type Reviewed = {
  word: ReviewWord,
  /** Its run in the phase. */
  generation: number,
  /** Absent if nobody asked it, because it reviews a design or somebody else's pull request. */
  scope?: ReviewScope,
};

export type RevisionLine = {
  number: number,
  author: string,
  at: string,
};

/** One flag that Orchard moves, or moved last. */
export type Rollout = {
  id: string,
  artifactId: string,
  flag: string,
  state: RolloutState,
  steps: Array<RolloutStep>,
  /** Why it is where it is, in Orchard's words. */
  now: string,
  numbers: Array<RolloutNumber>,
  /** The newest one first. */
  moves: Array<RolloutMove>,
  cleanUp: string,
  /** What the owner agreed to. */
  says: string,
  by: string,
  at: string,
  paused: boolean,
  /**
   * Stands for this pause, the newest step, where the flag is, who has it and whether it has to be off.
   * `MoveRollout.shown` sends it back.
   */
  shown: string,
  /** What the owner can do with it now. */
  can: Array<RolloutDoes>,
  /** Who gets it by the last look, such as "10%". Without it nobody can say that now. */
  share?: string,
  /** The flag's own place, independent of the deployment it waits for. */
  flagPlace?: string,
  /** Present until the owner confirms a move or the flag returns. */
  flagPlaceBefore?: string,
  /** Who had it before it was turned off, as long as it is off since. */
  was?: string,
  /** Since when `now` is so. */
  since?: string,
  /** A deployment could not be confirmed, also after the last step. */
  placeWarning?: string,
  /** When the place last answered, if it ever did. */
  placeReadAt?: string,
  /** When Orchard does what `now` ends with. */
  nextAt?: string,
  asks?: RolloutAsks,
  notEnough?: string,
  /**
   * How the flag goes away again. Without it the design keeps it, or its task was done before
   * Orchard looked after that.
   */
  end?: FlagEnd,
  /** Each step needs the owner's tap. A crossed limit turns it off without one. */
  kept?: KeptForPerson,
  logs?: RolloutLogs,
};

export type RolloutAsks = {
  /** `MoveRollout.asks` sends it back. */
  id: string,
  /** What the tap with a yes says. Without it only the owner can bring it back, at the flag itself. */
  yes?: string,
};

/**
 * - `go_on`: after a pause.
 * - `yes`: to `Rollout.asks`.
 * - `leave`: Orchard does nothing with this flag any more, and it stays as it is.
 */
export type RolloutDoes = "pause" | "go_on" | "yes" | "off" | "leave";

/** The agent that reads a log before each further step. */
export type RolloutLogs = {
  artifactId: string,
  title: string,
  accountId: string,
  /** How many agents started for it, and how many may. */
  used: number,
  most: number,
  getsThem: boolean,
  /** The newest one first. */
  readings: Array<LogReading>,
  signInNotice?: string,
  asks?: Asks,
};

export type RolloutMove = {
  actionId: string,
  /** Such as "10% → 50%". */
  says: string,
  at: string,
  /** Orchard saw it at the flag. */
  seen: boolean,
  /** What came of it if nobody saw it, or why it was turned off. */
  why?: string,
};

export type RolloutNumber = {
  artifactId: string,
  title: string,
  /** Such as "good up to 0.1, off from 0.2". */
  limits: string,
  /** Without it nobody has the flag, so nothing is measured. */
  is?: NumberIs,
  /** The worst one that was read last, and how much was measured for it. */
  value?: string,
};

/** What a design says about one flag that Orchard may not move yet. */
export type RolloutPlan = {
  /** As the design names it, or the title of what is linked. */
  flag: string,
  steps: Array<RolloutStep>,
  /** What Orchard does after the owner's yes. `Approval.rollouts` sends it back. */
  says: string,
  /** What has to be done first. Orchard gets no right for this flag as long as there is something. */
  missing: Array<string>,
  cleanUp: string,
  /**
   * Stands for what the kind of the flag does for it. It is there once nothing is missing, and
   * `ReadPlan` sends it back.
   */
  shown?: string,
  /**
   * Stands for the last right for this flag in the task: how it ended, the pause, the newest step,
   * who has the flag and whether it has to be off. Without it there was none. `ReadPlan` sends it
   * back.
   */
  before?: string,
  /** What else has to happen after it is off, if that is not enough. */
  notEnough?: string,
  /** The one of `Task.rollouts` that nobody watches now, and that this yes lets Orchard move again. */
  again?: string,
  /**
   * Set if an agent reads a log before each further step, once that log is linked.
   * `ReadPlan.reader` says which agent.
   */
  logs?: PlanLogs,
};

export type RolloutPlans = {
  plans: Array<RolloutPlan>,
  /** Why Orchard cannot read the schedule. The design cannot be approved like this. */
  wrong?: string,
};

/**
 * - `waits`: nobody has it yet, and Orchard waits for the change.
 * - `opens`: some have it, and the time of its step runs.
 * - `stands`: some have it, and the time of its step does not run.
 * - `asks`: it stands still until the owner answered `Rollout.asks`.
 * - `off`: Orchard turns it off, or tries that again.
 * - `replaced`: another design was approved.
 * - `left`: the owner moves the flag now.
 * - `over`: its task was dropped, or an older Orchard came back. If `can` has `leave` then, somebody can
 * have the flag, nobody watches it, and the owner did not say how it goes on.
 */
export type RolloutState = "waits" | "opens" | "stands" | "asks" | "off" | "done" | "replaced" | "left" | "over";

export type RolloutStep = {
  /** Such as "10%". */
  share: string,
  /** Such as "2 days". */
  lasts: string,
  is?: StepIs,
};

export type RuleEverywhere = {
  kindId: string,
  action: string,
  title: string,
  who: WhoMay,
  says: string,
  place?: string,
};

export type RuleHere = {
  projectId: string,
  taskId: string,
  /** `ActionRule.number`, and 0 for one that stands in what is different for the owner. */
  number: number,
  action: string,
  who: WhoMay,
  says: string,
  conditions: Array<ConditionHere>,
  /** Those that do not hold now, or of which nobody knows. */
  waitsFor: Array<NeededHere>,
  decision?: string,
  /** Permission this rule still needs from the task. */
  missing?: string,
  /** Absent for a rule of the project. */
  from?: FromYou,
  /** Why it does nothing here now, although its conditions may hold. */
  rests?: string,
  /** It asks the owner instead of doing it. */
  kept?: KeptForPerson,
};

export type RuleLook = {
  decision: string,
  rule: string,
};

export type RuleWould = {
  id: string,
  title: string,
  /** What is different after it, in the words of its kind. */
  changes?: string,
  artifactId?: string,
  /** The title of that. */
  on?: string,
  /** An agent proposed it, so it still waits for the owner's yes after that tap. */
  stillAsks?: boolean,
};

/**
 * Who may trigger the actions of a kind in a project. Where there is no rule, only the owner may.
 * It holds for what goes through Orchard. Say so beside it: an agent with a sign-in of its own can
 * act past it.
 */
export type Rules = {
  rules: Array<ActionRule>,
  /**
   * What the owner lets somebody do everywhere or at a place, where the project has no choice of
   * its own. It stands in `Kind.override`.
   */
  everywhere: Array<RuleEverywhere>,
};

/**
 * The owner took this task up again, or opened its initiative again. So what their rules would do outside now is
 * asked first.
 */
export type RulesRest = {
  taskId: string,
  title: string,
  /** Send it back with the tap that lets them act again. */
  since: number,
  because: string,
  then: Array<RuleWould>,
};

export type Run = {
  /** Goes up with every worker of the phase. Send it back with Start, Continue and Stop. */
  generation: number,
  accountId: string,
  startedAt: string,
  /** It could reach outside with logins of its own, so Orchard cannot know all that it did. */
  ownLogins: boolean,
  /** The design approval it worked from, and the revision that approved. */
  publication: number,
  revision: number,
  /**
   * `Account.signedIn` when it started. Absent if its tool said nothing then, or if the run is
   * from before Orchard kept that.
   */
  signedIn?: string,
  /**
   * One sentence: the same agent goes on from the run before, or a new one took over and why.
   * Absent at the first one of a phase, and for a run from before Orchard decided that.
   */
  agent?: string,
  /** Absent if the owner chose nothing. */
  asks?: Asks,
  /**
   * When the tool last wrote anything, while a phase's worker runs. That can be more than the
   * log shows. Absent before the first time, for a Lead and in a thread. An open page hears of
   * it once a minute at least. A long command gives no sign, and a tool that tries again
   * after an error of its provider gives one. So minutes of silence are no proof that it
   * hangs, and a sign is none that it gets on.
   */
  lastSign?: string,
  endedAt?: string,
  ending?: Ending,
  /** True for one that failed only because its account was at its usage limit. */
  atLimit?: boolean,
  /** One line, such as "The usage limit is reached until 23:08." */
  detail?: string,
  /** Edits it left after its last save, kept apart. Read them with `changes?of=<ref>`. */
  setAside?: SetAside,
  /** A folder on this computer with everything it left, because no save could take all of it. */
  kept?: string,
  /**
   * True while Orchard still cleans up after an ended one: something of it may still run, or its
   * edits are not kept yet. Until then its log can still grow, so nobody has read all of it,
   * and no other one can follow.
   */
  closing?: boolean,
  /** Present if the owner interrupted it and nothing goes on because of that yet. */
  interrupted?: Interrupted,
  /** Only of a run at work that Orchard looks after itself. Without it nobody can steer the agent. */
  hears?: Hears,
  /**
   * Those that the tool or a plugin named, in that order. None if a plugin named none. Absent
   * if Orchard looked after the run itself, and the tool named none.
   */
  models?: Array<Model>,
};

export type RunChecks = {
  requestId: string,
  /** The newest save, and what every required check said about it. */
  commit: string,
  checks: Array<SeenCheck>,
};

/** A run of any step of the same task. */
export type RunOfTask = {
  phaseId: string,
  generation: number,
  /** The model that this agent keeps, also if another one stepped in. Absent if nobody knows it. */
  model?: string,
};

/** Two tasks can have the same commit. Then it counts for both, and this names the first. */
export type RunningCheck = {
  name: string,
  taskId: string,
  title: string,
  startedAt: string,
};

export type RunningWorker = {
  phaseId: string,
  generation: number,
};

export type RunsNow = {
  phaseId: string,
  generation: number,
  /** Of the phase, or `Lead` or `Thread`. */
  name: string,
  /** Absent in a thread, which belongs to none. */
  projectId?: string,
  /** Absent for the Lead, and in a thread. */
  taskId?: string,
  /** Only in a thread. */
  threadId?: string,
  /** Of the task, or the first line of the thread. */
  title?: string,
  /**
   * Only in `Pausing`, and true: it waits for room on the disk and did not begin, so the pause
   * ends it.
   */
  waits?: boolean,
};

export type SaidBy = "repository" | "connector" | "owner";

/**
 * The owner declined a wish of this task, so no right of theirs opens anything for it. An agent can
 * ask again once something new was accepted, and that waits for the owner's tap.
 */
export type SaidNo = {
  /** Send it back to let the right count here again. */
  id: string,
  by: string,
  at: string,
  /** The number of the right that the project has now. Send it back too. */
  rule?: number,
  /** Its words. */
  says?: string,
};

export type Save = {
  number: number,
  commit: string,
  note: string,
  at: string,
};

export type SaveWorkflow = {
  requestId: string,
  base: string,
  restore?: string,
  compared: string,
  steps?: Array<EditedStep>,
};

/** The owner says by hand that a point of a task is reached, or not any more. */
export type SayPoint = {
  requestId: string,
  /** The accepted result of the task's last phase. */
  resultId: string,
  flag?: string,
  /** The highest `Word.number` on screen, or 0. */
  newest: number,
  point: Point,
  reached: boolean,
  note?: string,
};

/** `paused` would need the owner, but its project is paused. So it waits there and asks nobody. */
export type Section = "needs_you" | "working" | "waiting" | "settled" | "paused";

/** The page showed the news up to this one. */
export type SeeNews = {
  requestId: string,
  newest: number,
};

/** The page showed the thread. It starts nothing and approves nothing. */
export type SeeThread = {
  requestId: string,
  /** The last message that was on screen. What came after it stays unread. */
  newest: number,
  /** `Thread.back` on screen. The end of any other snooze stays unseen. */
  back?: string,
};

/** A check of the project as it was on screen. One that did not run yet waits, with attempt 0. */
export type SeenCheck = {
  name: string,
  state: CheckState,
  attempt: number,
};

/** `review` is as in `Approval`. */
export type SeenDesign = {
  revision: number,
  review?: string,
};

/** An initiative exactly as it was on screen. */
export type SeenInitiative = {
  id: string,
  version: number,
};

export type SeenPullRequest = {
  taskId: string,
  number: number,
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

/** Ending a setting keeps its number, so both go back. `ended` says whether `endedAt` was there. */
export type SeenSetting = {
  number: number,
  ended: boolean,
};

export type SeenStart = {
  phaseId: string,
  approval: number,
};

/** `WarnedTask.taskId` and its `state`. */
export type SeenTask = {
  taskId: string,
  state: string,
};

/** A worker exactly as it was on screen. */
export type SeenWorker = {
  phaseId: string,
  generation: number,
};

/** Refused if this is not the newest review of what the phase made any more. */
export type SendFindings = {
  /** `ChangeReview.resultId`. */
  reviewId: string,
  chosen: Array<FindingChosen>,
  others?: Array<OtherReview>,
  round?: number,
};

/** The answer comes before anything is sent. Then the task says how far it is. */
export type SendPullRequest = {
  requestId: string,
  /** Both as they were on screen. */
  sends: Sends,
  instead?: SendingShown,
  title: string,
  text: string,
  /** Only for one that this opens. Say it as it was on screen, also if it was fixed. */
  draft?: boolean,
  /** `PullRequest.wish.id`, if there was one on screen. */
  wish?: string,
};

/** One that was sent, as it was on screen. */
export type SendingShown = {
  id: string,
  tries: number,
};

/**
 * `half` did not get to the end. It goes on only with Finish. Of one that was `opened`,
 * `stands` says how it is now.
 */
export type SendingState = "sending" | "half" | "opened";

export type SendingThen = {
  shown: SendingShown,
  taskId: string,
  title: string,
  repository: string,
  branch: string,
  /** An update of this pull request. Absent for a new one. */
  onto?: number,
};

/** All that would leave this computer, besides the files, the title and the text. */
export type Sends = {
  /** The accepted result that it is about. The commit has exactly its files. */
  resultId: string,
  host: string,
  repository: string,
  /** Everybody can read it. */
  public: boolean,
  /** Everybody in the company that owns it can read it, and nobody else. */
  internal: boolean,
  /** The branch it is for. */
  base: string,
  branch: string,
  /** The one commit starts from this one. */
  parent: string,
  /**
   * Name and address, as the owner's own git says. The commit names them as its author and as
   * its committer.
   */
  author: string,
  /** The last line of the commit. The rest is the title. */
  credit: string,
  /**
   * The changed files that GitHub itself can run, without those that are gone. Sending may also start programs that the task
   * does not change, with the repository's secrets and before anybody merges.
   */
  programs: Array<string>,
  /** Checks that had not passed when it was accepted. */
  notPassed: Array<NotPassed>,
  /**
   * The number of the open pull request that this goes onto, as another commit on top of what was
   * sent before. Its title and text stay as they are at GitHub, so `text` is empty and only the
   * commit gets the title. Absent if this opens a new one.
   */
  onto?: number,
  /**
   * The commit of the base branch that came into the work after `parent`. It becomes the second
   * parent, so the commit is a merge, and `changes` compares with this one instead.
   */
  joined?: string,
  /**
   * The commit that was sent of the change that this one stands on, as long as this one shows its work
   * too.
   */
  standsOn?: string,
  /**
   * The kind whose artifact it becomes. Absent if none that the owner allowed can follow it, and if
   * this opens nothing new.
   */
  becomes?: Becomes,
};

/**
 * As `SendPullRequest`. Once it is accepted it stays so, whatever becomes of this. How far that
 * came stands in `Task.pullRequest`.
 */
export type SendsThen = {
  sends: Sends,
  instead?: SendingShown,
  title: string,
  text: string,
  draft?: boolean,
  wish?: string,
};

/** What the owner sent of the task. */
export type SentPullRequest = {
  /** Send it back with Finish, or with one that comes after it. */
  shown: SendingShown,
  state: SendingState,
  /** The accepted result that it has. The task can have a later one. */
  resultId: string,
  host: string,
  repository: string,
  base: string,
  branch: string,
  /** The one that was sent. It has the files of the accepted one, and another ID. */
  commit: string,
  title: string,
  sentAt: string,
  /** The owner left it as it is, so it does not wait for them any more. */
  letBe: boolean,
  /**
   * Branches of earlier ones that this one took the place of. They can still be there, and
   * Orchard removes none.
   */
  left: Array<LeftBranch>,
  /**
   * It was opened, and somebody put something else into it since. Then only a merge commit
   * shows that the work is in.
   */
  changed: boolean,
  /**
   * It went onto a pull request that was open already, or should. Then `title` is only that
   * of the commit.
   */
  onto: boolean,
  /** It was opened as a draft, or should be. */
  draft: boolean,
  /**
   * The approved design let Orchard send it, and nobody accepted this work as it is there yet.
   * `result_id` can then be one that waits for its checks, or that was sent back.
   */
  beforeYes: boolean,
  /** The save whose files it has, as in `PhaseResult.commit`. */
  work: string,
  /** It is open, and a kind that the owner allowed did not find it yet. Orchard tries again. */
  notLinked: boolean,
  /** The right of the owner that sent it without a tap, in the words that they said yes to. */
  allowedBy?: string,
  /** Only while a no still stops it. `DeclineWish` takes it. */
  wish?: string,
  /** What it became, also if the owner took that off the task since. */
  artifactId?: string,
  /** Whose choices of the owner count once it got to the end. Only present if it did not yet. */
  becomes?: Becomes,
  /** Present if it was opened, or if it goes onto one that is open. */
  number?: number,
  /** Where to read it. */
  address?: string,
  /**
   * How it was when Orchard asked last. Present if it was opened. Whether the work is in the
   * base branch is another question, which `TaskPlan.merged` answers.
   */
  stands?: Stands,
  /**
   * How far it came and why not further, or what else is in it, or why nobody knows how it
   * stands now, in sentences.
   */
  problem?: string,
};

export type Session = {
  signedIn: boolean,
  owner?: string,
  /**
   * Only in the answer to signing in. Keep it and send it as `X-Orchard-Page-Key` with every
   * request. The cookie alone opens nothing.
   */
  pageKey?: string,
  /** Only stand-ins work here, and everything is gone when Orchard stops. */
  demo?: boolean,
  /**
   * Higher than for every session that began before this one, unless the computer's clock was
   * set back and Orchard started again between the two. A browser cannot order them itself,
   * because what it remembers can be thrown away.
   */
  began?: number,
  /**
   * The owner signed out of the session whose cookie and key came with this. Any other end
   * is not said. This one is forgotten when the session would have run out, after several
   * newer ones, and when Orchard stops.
   */
  left?: boolean,
};

/**
 * Starts nothing. It is only for results that come after it, of tasks that keep exactly this
 * text of the workflow. Without a Lead nobody can choose it.
 */
export type SetAccepts = {
  requestId: string,
  workflow: string,
  /** `Workflow.fingerprint` as it was on screen. */
  fingerprint: string,
  /** Every phase of the workflow, in order. */
  phases: Array<AcceptBy>,
  /** The account of the project's Lead on screen, if the Lead accepts anything. */
  leadAccountId?: string,
  /** The workflow's newest setting on screen, also if it had ended. */
  was?: SeenSetting,
};

export type SetAgent = {
  requestId: string,
  /** Absent takes it away. The page then asks at each start. */
  agent?: Agent,
  /** `Project.agent` on screen. */
  was?: Agent,
};

export type SetAside = {
  ref: string,
  files: number,
  /** True while its agent is about to go on after an interrupt, and with these edits. */
  goesAlong?: boolean,
  /**
   * The worker that began with these edits, because its agent went on after the owner interrupted
   * this one. Without this and `goesAlong` no other worker gets them.
   */
  takenBy?: number,
};

/** What follows at the limit of an account. It counts for runs that end after this tap. */
export type SetAtLimit = {
  requestId: string,
  /** `LimitChoice.number` and `holds` on screen. */
  number: number,
  holds: boolean,
  /** Absent if the owner wants to be asked. */
  then?: ThenAtLimit,
};

export type SetBudget = {
  requestId: string,
  budget: BudgetChoice,
  /** The setting on screen before the change. */
  was: Budget,
  /** `Allowing.starts` on screen. Absent, nothing may start with it. */
  starts?: Array<SeenStart>,
  /** `Allowing.goesOn` on screen. Absent, nothing may go on with it. */
  goesOn?: Array<SeenWorker>,
  /** `Allowing.later` on screen. Refused if it is true by now and was not there. */
  later?: boolean,
};

export type SetFavorite = {
  requestId: string,
  /** `OfferedModel.name`. */
  model: string,
  isFavorite: boolean,
};

/** Starts nothing. */
export type SetHowToTry = {
  requestId: string,
  /** Absent takes it away. */
  howToTry?: HowToTry,
  /** `Project.howToTry` as it was on screen. */
  was?: HowToTry,
};

/** A key that another project has or had is refused. The earlier ones of this one still find its tasks. */
export type SetIdentity = {
  requestId: string,
  identity: ProjectIdentity,
  /** `Project.identity` as it was on screen. */
  was: ProjectIdentity,
};

export type SetKeeps = {
  requestId: string,
  /** From 1 to 99. Absent if the owner keeps nothing. */
  percent?: number,
  /** `KeepsRest.percent` on screen before the change. */
  was?: number,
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
  /** What it asks its tool for, from its next run on. */
  asks?: Asks,
};

/**
 * `who`, `draft`, `words` and `says` are one of `MayCreate.choices`. Without them only the owner
 * opens one again.
 */
export type SetMayCreate = {
  shown?: string,
  requestId: string,
  number: number,
  who?: WhoMay,
  draft?: boolean,
  words?: boolean,
  says?: string,
};

/** The owner's yes to exactly this text. */
export type SetOverride = {
  requestId: string,
  text: string,
  /** `KindOverride.number` on screen, and 0 if there was none. */
  after: number,
  /** `Kind.shown` on screen. */
  files: string,
};

/** The whole plan beside the design. It replaces what was there. */
export type SetPlan = {
  requestId: string,
  /** `Task.plan.version` on screen. */
  version: number,
  /** Absent if the change ships behind no flag. */
  flag?: string,
  waits: Array<NewWait>,
};

/** Of a project, an initiative or a task. It starts nothing. */
export type SetPriority = {
  requestId: string,
  /** What it said itself on screen. Absent if that came from above. */
  was?: Priority,
  /** Absent to take what stands above it. */
  priority?: Priority,
};

export type SetRule = {
  requestId: string,
  kindId: string,
  action: string,
  /** For an exception. At most one of them. */
  taskId?: string,
  artifactId?: string,
  /** Absent takes this choice away. Then the next wider one counts. */
  who?: WhoMay,
  conditions: Array<Condition>,
  input: Array<InputLimit>,
  everyHours?: number,
  /** One of `KindAction.choices`. Its conditions count besides those in `conditions`. */
  when?: string,
  /**
   * Only by itself, and only for an action with `later`. Absent stands for 3 tries and 5
   * minutes.
   */
  again?: Again,
  /** `KindAction.shown` on screen. */
  shown: string,
  /** `ActionRule.number` on screen, and 0 if there was none. */
  number: number,
};

/**
 * Whether an account that is paid by use may start by itself. A Lead also needs
 * `SetLead.starts_itself`, and both need a budget.
 */
export type SetStarts = {
  requestId: string,
  starts: Starts,
  /** `Account.by_use` on screen, so a yes never counts for other settings. */
  byUse: PaidByUse,
};

export type SetTaskAccess = {
  requestId: string,
  number: number,
  shown: string,
  action: string,
  allow: boolean,
};

/** Reads the branch before anything is changed, so a wrong name is refused. */
export type SetUpstream = {
  requestId: string,
  /** Absent takes it away. */
  upstream?: UpstreamAt,
  /** What was on screen. Absent if there was none. */
  was?: UpstreamAt,
};

export type SettingsShown = {
  name: string,
  base: string,
  checks: Array<CheckCommand>,
};

/** The owner found out whether an unsure one happened, or what became of a request. */
export type SettleAction = {
  requestId: string,
  happened: boolean,
};

/** Not a tap, so it has no `requestId`. */
export type SignIn = {
  code: string,
};

/**
 * Whether the workflow is still what the owner saw when they set who accepts.
 * - `changed`: new tasks ask the owner for everything. Tasks from before keep the setting.
 * - `gone`: no pack has it any more. Tasks from before keep the setting.
 */
export type SinceSet = "same" | "changed" | "gone";

export type Skill = {
  name: string,
  description: string,
};

/** Apart from `Pack`, which every new task reads. The texts of a large pack are megabytes. */
export type SkillText = {
  /** The whole `SKILL.md`, as an agent gets it. */
  text: string,
};

export type SortInbox = {
  requestId: string,
  sorted: Sorted,
};

/**
 * What the owner sees first.
 * - `blocking`: what holds up more tasks, then the priority, then the oldest.
 * - `priority`: the priority, then what holds up more tasks, then the oldest.
 */
export type Sorted = "blocking" | "priority" | "oldest";

/** Who wrote in a thread. */
export type Speaker = "owner" | "agent";

export type Stands = "open" | "closed" | "merged";

export type Start = {
  requestId: string,
  /** The command warning shown beside Try anyway, for this run alone. */
  commandWarning?: string,
  accountId: string,
  /** `Account.signedIn` on screen. */
  signedIn?: string,
  publication: number,
  /** `Task.plan.version` on screen. */
  plan: number,
  /** The newest generation on screen, or 0. */
  generation: number,
  /** The commit it would start from, as shown. */
  baseCommit: string,
  /** What the next worker gets, as shown. */
  earlier: Array<string>,
  waiting: Array<string>,
  /**
   * `Paused.number` on screen. This task then goes on, and the others stay paused. Absent if
   * the project is not paused.
   */
  pause?: number,
  /** `Task.pace` on screen, with `pause`. */
  pace?: number,
  asks?: Asks,
  /** As in `ByItself`. */
  keep?: boolean,
  /**
   * `revision` of the newest version in `Task.designing`, which this worker would read. Only for a step
   * that reviews the design.
   */
  design?: number,
};

/**
 * The same for a design that is approved already, and only for phases without a worker so far.
 * It takes the place of an earlier one.
 */
export type StartByItself = {
  keep?: boolean,
  choices?: Array<StepChoice>,
  agents?: Array<StepAgent>,
  requestId: string,
  accountId: string,
  /** Each with 0, because none had a worker on screen. */
  phases: Array<SeenWorker>,
  /** `Account.signedIn` on screen. */
  signedIn?: string,
  /** `Task.startsBefore`, or 0 and false if it is absent. */
  before: StartsShown,
  /** Both as in `Start`. */
  pause?: number,
  pace?: number,
  publication: number,
  /** The newest revision on screen. */
  newest: number,
  /** `Task.plan.version` on screen. */
  plan: number,
  asks?: Asks,
  /** These as in `ByItself`. */
  startsFrom: string,
  tries?: number,
  checksAccept?: boolean,
  requestChecks?: boolean,
  /** The exact commands beside the tap. Required when checks may accept. */
  checksShown?: Array<CheckCommand>,
};

/**
 * Starts the project's program from this result, on this computer only. Not a change, so a
 * repeat after a restart of Orchard starts it again.
 */
export type StartPreview = {
  requestId: string,
  resultId: string,
  commit: string,
  /** `Project.howToTry` as it was on screen. */
  howToTry: HowToTry,
  /** The one that `GET /api/previews` showed. Absent if there was none. */
  newest?: string,
};

/**
 * One tap for a review: the task, its design as shown, and its first worker. Everything is
 * `Incoming` as it was on screen.
 */
export type StartReview = {
  requestId: string,
  look: string,
  id: VersionOf,
  version: string,
  design: string,
  /** `Incoming.checks`, or empty if none of them should run its code. */
  checks: Array<string>,
  accountId: string,
  /** `Account.signedIn` on screen. */
  signedIn?: string,
  /**
   * `Paused.number` on screen. This task then goes on, and the others stay paused. Absent if
   * the project is not paused.
   */
  pause?: number,
  asks?: Asks,
};

/** Begins a thread and starts its agent with the same tap. */
export type StartThread = {
  requestId: string,
  text: string,
  accountId: string,
  /** `Account.signedIn` on screen. */
  signedIn?: string,
  asks?: Asks,
  /**
   * The full path of a git repository that every run in this thread reads. It gets a copy of the
   * last commit there, and nothing changes the folder. With it, `git` and `commit` are needed.
   */
  folder?: string,
  /**
   * `Repository.git` of it as it was on screen. Refused as outdated if the folder leads
   * elsewhere now.
   */
  git?: string,
  /** `Repository.commit` of it as it was on screen. Refused as outdated if there is a newer one. */
  commit?: string,
};

export type Starts = "ask" | "balanced";

/**
 * Phases that start without another tap, once each. It ends if the design, the flag, the
 * waits or the account change, or if the task is dropped.
 */
export type StartsItself = {
  /** Send it back with Ask me first. */
  number: number,
  accountId: string,
  /** Those that got no worker since. */
  phaseIds: Array<string>,
  by: string,
  at: string,
  /** False once it ended. `says` then has the reason. */
  holds: boolean,
  /**
   * How often Orchard may send each change back by itself, across its phases.
   * The count used is for the next change with a try left, or the first pending one if none has any.
   */
  tries: number,
  triesUsed: number,
  /** When the next of them starts and what comes after a no, in sentences. */
  says: string,
  upcoming?: Array<StepPlan>,
  agents?: Array<PlannedAgent>,
  /** What each of them asks its tool for. Absent if the owner chose nothing. */
  asks?: Asks,
  /** It should have started and could not, in a sentence. Orchard tries again. */
  stuck?: string,
};

/** The newest approval of a task to start by itself: its number, and whether it still held. */
export type StartsShown = {
  number: number,
  holds: boolean,
};

export type StartsThen = {
  taskId: string,
  title: string,
  phaseId: string,
  name: string,
  accountId: string,
  /** Which approval says so, and when the owner gave it. */
  approval: number,
  at: string,
  /** Why it does not start at once. */
  detail?: string,
};

/** The words of a pull request at GitHub. Somebody else can have written them. */
export type StaysThere = {
  title: string,
  text: string,
};

export type Steered = {
  word: SteeredWord,
  /** The names of the products that this is about. */
  products: Array<string>,
  /** The plugins that this is about. */
  plugins: Array<string>,
};

/**
 * - `yes`: somebody did.
 * - `unknown`: Orchard cannot tell.
 */
export type SteeredWord = "yes" | "unknown";

/** The complete choice on screen for a step that differs from the task. */
export type StepAgent = {
  phaseId: string,
  accountId: string,
  signedIn?: string,
  asks?: Asks,
};

/** The choice the Host resolved, before a short model name became a full one. */
export type StepChoice = {
  phaseId: string,
  stepName?: string,
  projectId?: string,
  source: string,
  accountId: string,
  model?: string,
  effort?: string,
};

export type StepIs = "over" | "now" | "next";

/** What of a task waits. `merging` can wait only in words, because the owner merges. */
export type StepKind = "designing" | "phase" | "merging";

/** The Host resolves a proposed step before showing it and again at approval. */
export type StepPlan = {
  phaseId: string,
  source: string,
  accountId: string,
  maySpend: boolean,
  asks?: Asks,
  missing?: boolean,
  needsFullName?: boolean,
  blocked?: string,
};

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

export type StopPreview = {
  requestId: string,
  previewId: string,
};

export type StopTrial = {
  requestId: string,
  trialId: string,
};

export type StoppedRepair = {
  taskId: string,
  title: string,
  why: string,
};

/** What takes room on the disk of this computer. */
export type Storage = {
  /** Where all of it lies. */
  folder: string,
  /** The next answer says something newer. */
  isMeasuring: boolean,
  isClearing: boolean,
  /** It could not be read the last time. Orchard tries again when somebody looks some minutes later. */
  couldNotMeasure: boolean,
  /** Absent if the system does not say. */
  disk?: DiskNow,
  /** Absent until all of it was read, and once that failed or a tap found that it is not true any more. */
  measured?: Measured,
  /** What the last tap cleared since Orchard started. */
  cleared?: Cleared,
};

/**
 * What something on the disk is for. They come in this order.
 * - `projects`: Orchard's own copies of the projects with every save, the Lead's notes and the edits
 * of threads. It can be the only copy.
 * - `working`: the folders of agents and checks, what a tool keeps so that the same agent can go on,
 * and what tools wrote about bad ends. All of it goes by itself.
 * - `record`: tasks, conversations, logs and evidence.
 * - `kept`: folders with something that no save can hold. The owner decides about them.
 * - `downloads`: what the owner prepared for checks.
 * - `copies`: Orchard's copies of folders that threads read.
 * - `before`: the way back from an update, and what going back left.
 * - `other`: everything else in Orchard's folder, also what the owner put there.
 */
export type StorageOf = "projects" | "working" | "record" | "kept" | "downloads" | "copies" | "before" | "other";

export type StorageUse = {
  is: StorageOf,
  bytes: number,
};

export type SuggestedAccept = {
  by: SuggestedWho,
  /** What has to hold for exactly the commit of the result. */
  needs: Array<AcceptNeed>,
};

/** The name of a workflow step and the suggested model. Only the Lead can suggest an account. */
export type SuggestedModel = {
  step: string,
  model: string,
  accountId?: string,
};

/** `lead_when_sure` is the Lead, and the owner if something hints at a doubt. */
export type SuggestedWho = "lead_when_sure" | "lead";

export type Take = {
  requestId: string,
  version: number,
};

/** The owner accepts everything again. What the Lead accepted before stays. */
export type TakeBackAccepts = {
  requestId: string,
  /** `AcceptSetting.number` of each. */
  numbers: Array<number>,
};

export type TakeBackKind = {
  requestId: string,
  /** `Kind.yes_at` on screen. */
  at: string,
};

export type TakeBackReader = {
  requestId: string,
};

/** It also takes back the yes. */
export type TakeOutKind = {
  requestId: string,
  /** `Kind.shown` on screen. If it is the one of `newer`, only that copy goes, and the yes stays. */
  shown: string,
  /** The `id` of each of `Kind.uses` on screen. Nothing else of it is compared. */
  uses: Array<string>,
};

/** The owner decides a result themselves that is with the Lead. */
export type TakeResult = {
  requestId: string,
  resultId: string,
};

export type TakeUpTask = {
  requestId: string,
  publication: number,
  resultId?: string,
  /** The completed initiative that this opens again, if its initiative is one. */
  opens?: SeenInitiative,
};

/**
 * `waits` is for the Lead's next look or its next run, so a Lead at work did not read it yet.
 * `with_lead` means that the run that goes on got it. One that the owner took back is `answered`.
 */
export type TalkState = "waits" | "with_lead" | "answered";

export type Task = {
  outcome: string,
  /**
   * If an agent designs in this task, its revisions are briefs and designs, and `designing` says
   * which ones are designs.
   */
  design: Design,
  phaseDetails: Array<Phase>,
  requests: Array<HelpRequest>,
  artifacts: Array<TaskArtifact>,
  /** The flags of the newest approval that has some, and those of older ones that still have to go. */
  rollouts: Array<Rollout>,
  /**
   * What the work of now takes back for good, a sentence for each flag. The owner reads it before
   * they accept or send that.
   */
  takesOut: Array<string>,
  plan: TaskPlan,
  /** What always needs a person here. */
  kept: Array<KeptForPerson>,
  /**
   * Goes up whenever the owner lets the task go on in a paused project or holds it again,
   * and whenever what they approved to start by itself is saved or ends.
   */
  pace: number,
  limits?: ActionComparison,
  workflowVersion?: string,
  /** The Lead may accept these steps if started by hand, including those already underway. */
  leadByHand?: Array<string>,
  /** The checks may accept these steps if this approval starts both the step and its successor. */
  checksTogether?: Array<string>,
  /** Only the initial choice beside “Use the new checks”. Absent where it cannot apply. */
  checksChoice?: boolean,
  /**
   * The steps of the existing approval to which this choice applies.
   * Like lead_by_hand, step IDs for several changes and workflow names for one.
   */
  checksUnder?: Array<string>,
  /** What the owner approved to start by itself. Absent once all of it has started. */
  startsItself?: StartsItself,
  /**
   * The newest such approval, also once all of it has started. Send it back as `before` when
   * the owner approves another one. Absent if there never was one.
   */
  startsBefore?: StartsShown,
  /**
   * Its changes, if it has more than one or ever had: each with steps and a pull request of its own,
   * in the order in which one agent builds them. Those that the design left out come last.
   */
  changes?: Array<TaskChange>,
  /**
   * What approving the newest version of the design makes of its changes, also if it is approved
   * already. Absent if that names none.
   */
  namesChanges?: NamedChanges,
  behind?: Behind,
  /** Outcomes kept after the owner took a confirmed change off this task. */
  mergeHistory?: Array<string>,
  /** The connected tool that wrote its first text, by the owner's name for it. */
  draftedBy?: string,
  /** The thread that the owner made it of. */
  cameFrom?: CameFrom,
  /** Set if the task reviews what somebody else wrote. */
  review?: Review,
  /** The task came back, and a rule of the owner would do something for it now. Absent while none would. */
  rulesRest?: RulesRest,
  /** Set if an agent designs in it before anything is built. */
  designing?: Designing,
  /** What its workflow leaves to the owner. Absent if that is nothing. `phases` has only what is on. */
  optional?: Array<Optional>,
  /** The steps that are off because of that. Absent if there are none. */
  offSteps?: Array<OffStep>,
  suggestedModels?: Array<SuggestedModel>,
  /** What the newest version of the design says about flags, as long as Orchard has no right for it. */
  rolloutPlans?: RolloutPlans,
  /**
   * The newest review of the change by each step that is one, also after the work went on. Absent
   * if nobody reviewed it yet.
   */
  changeReviews?: Array<ChangeReview>,
  /** The owner allowed it with the design, and it counts now. */
  drafts?: AllowsDrafts,
  /** Accepted work taken up again for a review. Newest first. */
  reviewRepairs?: Array<ReviewRepair>,
  id: string,
  /**
   * The key of its project and its number there, such as `RGW-14`. The number never changes. An
   * earlier key of the project finds the task too.
   */
  shortName: string,
  projectId: string,
  title: string,
  workflow: string,
  updatedAt: string,
  phases: Array<PhaseLine>,
  stage: TaskStage,
  /** What still holds it back or will, one line for each point that is not reached. */
  waits: Array<WaitLine>,
  /** The tasks that it waited for and waits for no more. */
  followed: Array<string>,
  /** The tasks that wait for this one and are not finished. */
  waitedForBy: Array<string>,
  /** It reviews what somebody else wrote. Nothing of it is ever merged, so accepted is its end. */
  onlyReads: boolean,
  priority: Ranked,
  /** If it has several changes, how many of them are merged. */
  changesMerged?: ChangesMerged,
  initiativeId?: string,
  /** The account of the agent that worked on it last. Absent if none ever did. */
  agent?: string,
  /** The result that finished this change, including the last reviewer accepted. */
  acceptedResult?: string,
  pullRequest?: SentPullRequest,
  afterAcceptance?: AfterAcceptance,
  afterEnding?: AfterAcceptance,
  /** When a new design would make the earlier result final, its own exposure applies. */
  afterApproval?: AfterAcceptance,
  merging?: string,
  /** What the owner went on without. */
  leftOut?: LeftOut,
  /** What the owner can go on without now. */
  rest?: Rest,
  /** What somebody else wants to open for this work. Absent once it was sent, declined or put away. */
  wish?: Wish,
  /** Absent once the owner sent something themselves, or let their right count here again. */
  saidNo?: SaidNo,
};

export type TaskAccess = {
  shown: string,
  comment?: boolean,
  change?: boolean,
};

/** The same, for the page of the task. */
export type TaskArtifact = {
  linkId: string,
  artifact: ArtifactSummary,
  /** Updates that need the owner, oldest first. */
  held: Array<ArtifactNews>,
  /** Other pending updates, including observations during a rollout. */
  waiting: Array<ArtifactNews>,
  /** After ten batches in a row that went by themselves, the owner is asked again. */
  asksAgain: boolean,
  /** Offered again only beside the tap that approves work. */
  proposal?: TaskAccess,
  conversations?: Array<ReviewConversation>,
  /** The total before the reader shortened its list. During an outage this is the last known count. */
  conversationCount?: number,
  /** No current reading of the conversations. Never infer zero from an absent list. */
  conversationsUnread?: boolean,
};

export type TaskAtOnce = {
  taskId: string,
  title: string,
};

export type TaskChange = {
  id: string,
  title: string,
  state: ChangeState,
  /** The stage of this change on its own. */
  stage: TaskStage,
  /** What it waits for or how it stands. One sentence of Orchard's. */
  says: string,
  /** Its steps, of those in `Task.phases`. None if the design left it out. */
  phaseIds: Array<string>,
  /** The `id` of the change that has to be merged before it. */
  standsOn?: string,
  /** The design left it out, whatever became of it since. It can be merged all the same. */
  out?: boolean,
  /** The result that finished this change, including the last reviewer accepted. */
  acceptedResult?: string,
  pullRequest?: SentPullRequest,
  afterAcceptance?: AfterAcceptance,
  afterEnding?: AfterAcceptance,
  /** When a new design would make the earlier result final, its own exposure applies. */
  afterApproval?: AfterAcceptance,
  merging?: string,
  /** What the owner went on without. */
  leftOut?: LeftOut,
  /** What the owner can go on without now. */
  rest?: Rest,
  /** What somebody else wants to open for this work. Absent once it was sent, declined or put away. */
  wish?: Wish,
  /** Absent once the owner sent something themselves, or let their right count here again. */
  saidNo?: SaidNo,
};

/** What the plan says beside the design, and what is known about the task's own points. */
export type TaskPlan = {
  /** Goes up with every new flag or list of waits. 0 before the first one. */
  version: number,
  /** The Lead cannot rename or take away a flag that is the owner's. */
  flagByOwner: boolean,
  waits: Array<Wait>,
  /** Oldest first, also those about an earlier result or flag, which count for nothing. */
  words: Array<Word>,
  /**
   * The results that count as merged, also an earlier one, by the rule that `Merged` reads
   * by. So a no of the owner holds, whatever the base branch says after it.
   */
  merged: Array<string>,
  /** The feature flag that the change ships behind. */
  flag?: string,
  /** What the step that the task is at waits for, all in one. */
  says?: string,
  /** Since when it is done. */
  doneAt?: string,
  dropped?: DroppedTask,
};

/**
 * Where a whole task stands. Only `done` and `dropped` are finished.
 * - `open`: a phase is neither accepted nor left out.
 * - `on_its_way`: accepted, but nobody said that it is merged, or on for everyone if it has a
 * flag.
 */
export type TaskStage = "open" | "on_its_way" | "done" | "dropped";

export type TaskSummary = {
  id: string,
  /**
   * The key of its project and its number there, such as `RGW-14`. The number never changes. An
   * earlier key of the project finds the task too.
   */
  shortName: string,
  projectId: string,
  title: string,
  workflow: string,
  updatedAt: string,
  phases: Array<PhaseLine>,
  stage: TaskStage,
  /** What still holds it back or will, one line for each point that is not reached. */
  waits: Array<WaitLine>,
  /** The tasks that it waited for and waits for no more. */
  followed: Array<string>,
  /** The tasks that wait for this one and are not finished. */
  waitedForBy: Array<string>,
  /** It reviews what somebody else wrote. Nothing of it is ever merged, so accepted is its end. */
  onlyReads: boolean,
  priority: Ranked,
  /** If it has several changes, how many of them are merged. */
  changesMerged?: ChangesMerged,
  initiativeId?: string,
  /** The account of the agent that worked on it last. Absent if none ever did. */
  agent?: string,
};

export type TaskTitle = {
  taskId: string,
  title: string,
};

/**
 * How the owner gets exactly this commit into a folder of its own, to test it before they
 * decide. Orchard only shows these commands and runs neither.
 */
export type TestIt = {
  folder: string,
  take: string,
  /** For afterwards. Orchard never removes the folder. */
  remove: string,
};

export type TheirFile = {
  path: string,
  was: FileWas,
  /** What it is now, or was before it was removed. */
  holds: FileHolds,
  /** A coding tool would follow what it says, such as `AGENTS.md`. */
  steers: boolean,
};

export type ThenAtLimit = {
  step: LimitStep,
  /** Where it goes on: the account itself, or the backup. */
  accountId: string,
  /** The full name of the model. A lighter one has to be named. */
  asks?: Asks,
  /** `Account.signed_in` on screen, of the account that has the limit. */
  signedIn?: string,
  /** The same of `account_id`. */
  theirs?: string,
};

export type ThenShown = {
  id: string,
  about: string,
};

/**
 * The owner writes, an agent answers, and it goes on. It belongs to no project, and its agent
 * sees none. Only the owner's tap starts a run in it, and each run reads the talk anew.
 */
export type Thread = {
  id: string,
  /** The first line of its first message, which is what the page calls it. */
  begins: string,
  /** The number of its last message, and when that was written. */
  newest: number,
  at: string,
  /** `stopped` says that the last run did not end normally, also if the owner stopped it. */
  status: LeadStatus,
  place: ThreadPlace,
  /**
   * Orchard still cleans up after the last run, so no other one can start yet. That takes a
   * moment. If it takes long, the log says why.
   */
  isEnding: boolean,
  /**
   * An agent wrote something that the owner did not have on screen yet, on any device. Never
   * for the owner's own words.
   */
  unread: boolean,
  /** The newest one. */
  run: Run,
  /**
   * The tasks that came from it, oldest first. The owner wrote them beside it, or accepted them
   * in the list of a Lead that had it to read.
   */
  became: Array<Became>,
  /** The projects whose Leads the owner handed it to, each with the time that reached furthest. */
  handedTo: Array<HandedTo>,
  /**
   * A message of the owner has no answer, no agent is at work and nothing of the last run is
   * left, so it needs a tap. `POST /api/threads/:id/messages` without a text starts an agent
   * for it. This is when the owner wrote the oldest of them. Absent while it is
   * snoozed or settled.
   */
  waits?: string,
  /**
   * When it comes back by itself, only while it is snoozed. The next message in it brings it back
   * before that.
   */
  until?: string,
  /**
   * The time until which it was snoozed, once that came. Absent again as soon as a page showed it,
   * see `POST /api/threads/:id/seen`.
   */
  back?: string,
  /** The folder that it reads for good. Absent if it reads none. */
  reads?: FolderRead,
};

export type ThreadMessage = {
  n: number,
  from: Speaker,
  /** The owner's name, or the ID of the account that the agent ran on. */
  by: string,
  at: string,
  text: string,
  /** The request that sent these words, on the owner's page. Absent for older messages. */
  receipt?: string,
  /** Only for the owner's. `with_lead` means that the agent at work got it. */
  state?: TalkState,
  /** Only for the owner's. */
  fate?: Fate,
  /** Only for an agent's, in a thread that reads a folder: what it had of it. */
  read?: ReadAt,
};

/**
 * Whose turn it is in a thread, and its place in a list.
 * - `yours`: the agent answered, asks something or failed, and the owner put it away neither for a
 * while nor for good.
 * - `working`: an agent is at work.
 * - `snoozed`: away until `Thread.until`.
 * - `settled`: away until the owner takes it back.
 */
export type ThreadPlace = "yours" | "working" | "snoozed" | "settled";

export type ThrowAwayDraft = {
  requestId: string,
};

export type Tone = "good" | "warn" | "bad";

/** What came of asking a tool now. */
export type ToolAnswer = {
  account: Account,
  at: string,
  /** If not, the tool is still thinking. Orchard goes on waiting, and `account` is from before. */
  answered: boolean,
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

/** How a phase stands with the runs that Orchard starts by itself after a no. */
export type Tries = {
  /** Oldest first, also those under an earlier approval. */
  all: Array<Try>,
  /** `Try.generation` of the one that the newest run belongs to. Absent if that belongs to none. */
  now?: number,
  next?: NextTry,
};

/** It ends with the next result, or when the owner opens earlier work again. */
export type Try = {
  /** Which one of how many. All phases of one approval share them. */
  n: number,
  of: number,
  /** The run that Orchard started for it, see `Run`. */
  generation: number,
  at: string,
  /** Such as "Unit tests failed". */
  because: string,
  /** The checks that failed before it, as they were then. */
  failed: Array<FailedCheck>,
  /** The commit that it began from. `GET /api/phases/{id}/changes` takes it as `since`. */
  from: string,
  /** The last commit saved within it. */
  to?: string,
  /** The agent's own words about its result. Absent if it has none, or none yet. */
  summary?: string,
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

/**
 * - `later`: its checks still run. If one fails, the work goes back.
 * - `again`: it goes back as soon as it can.
 * - `interrupted`: the run of a try ended for another reason. Continue goes on within the same try.
 * - `owner`: a try could answer it, and Orchard does not try again.
 */
export type TryStep = "later" | "again" | "interrupted" | "owner";

export type UnfinishedRequest = {
  taskId: string,
  title: string,
  shown: SendingShown,
  state: SendingState,
};

export type Unlink = {
  requestId: string,
  number: number,
  endsYes?: boolean,
};

/**
 * `changed`: somebody reviewed a version before it, and the owner can approve this one all the same.
 * `never`: no review of a design for this brief is complete, see `Designing.needsReview`.
 */
export type Unreviewed = "changed" | "never";

/**
 * Sections of a design that still say exactly what the template says. The template is the one of
 * the workflow as it was when the task or the list was made. It refuses nothing.
 */
export type Untouched = {
  /** Their headings, in the order of the text. */
  sections: Array<string>,
  /** Nothing else stands there: the design is still the template. */
  all: boolean,
};

/** A thread as far as the page showed it. */
export type UpTo = {
  threadId: string,
  newest: number,
};

/**
 * A branch on GitHub, or on a GitHub of a company. Orchard reads it with the owner's own
 * sign-in. If it is newer than `base`, new work starts from it.
 */
export type Upstream = {
  /** Such as `github.com`. */
  host: string,
  /** Such as `tide/timer`. */
  repository: string,
  branch: string,
  /** What the owner chose, see `UpstreamAt.opens`. */
  opens?: string,
  /** When it was last read. Absent if it was not since Orchard started. */
  readAt?: string,
  /**
   * Why it cannot be used now, in plain words. While it cannot be read, what was read last
   * counts. Without `problem_since` it was read, but does not fit to `base`, and nothing new
   * starts.
   */
  problem?: string,
  /** Since when it cannot be read. Absent if it can. */
  problemSince?: string,
};

export type UpstreamAt = {
  host: string,
  repository: string,
  branch: string,
  /**
   * Who opens its pull requests: the ID of a kind that can, or `gh`. Absent lets Orchard take
   * the only kind that can, and otherwise `gh`.
   */
  opens?: string,
};

export type UsageLimit = {
  /** When it probably resets. */
  until: string,
  /** The tool named no time, so this is an hour after the run that hit it. */
  guessed: boolean,
};

export type UsualAgent = {
  /** `Project.agent` on screen. */
  agent?: Agent,
};

export type Verdict = "accept" | "only_accept" | "send_back";

/** Which thing at the host, in a part of it. */
export type VersionOf = {
  /** Such as `tide/timer`. */
  scope: string,
  /** Such as `12`. */
  name: string,
};

export type Wait = {
  on: string,
  step: StepKind,
  until: Point,
  reads: PointRead,
  /** Why, in the words of whoever set it. Empty if the owner gave no reason. */
  why: string,
  /**
   * It counts as the owner's, so the Lead cannot loosen it. That is also true for a
   * stricter one that the Lead put in place of one of the owner's.
   */
  byOwner: boolean,
  /**
   * Somebody said that the other task is merged, such as the owner after a squash, and
   * Orchard does not see its commit in the base branch. A worker that starts now may not get
   * that code, so say it beside Start.
   */
  notInBase: boolean,
  /** The name of the phase, if `step` is one. */
  phase?: string,
  /** Absent once the point is reached or the task is finished. */
  says?: string,
};

/** The whole sentence is Orchard's. `on` is the other task, for a link. */
export type WaitLine = {
  on: string,
  until: Point,
  says: string,
};

export type WaitsOn = {
  artifactId: string,
  title: string,
  events: Array<string>,
};

export type WaitsThere = {
  projectId: string,
  /** The questions of workers. */
  questions: number,
  /** Everything else. */
  others: number,
};

/** How a task wants one event. `event` is one of `Kind.events`. */
export type Wanted = {
  event: string,
  how: How,
};

export type WarnedTask = {
  taskId: string,
  /** Stands for everything that was known about the task. Only send it back. */
  state: string,
  /** What stays as it is, or when it was last checked. */
  says: string,
};

export type WatchedFlag = {
  taskId: string,
  title: string,
  /** The rollout ID. Its artifact can be used by another rollout later. */
  id: string,
  artifactId: string,
  flag: string,
  /** The rollout counter. A fresh observation can change the share without advancing it. Use shown for handover. */
  revision: number,
  /** As on Rollout. An action still needs the rights on that task. */
  shown: string,
  /** Who had it at the last look. Missing when that is unknown. */
  share?: string,
  /** The flag's own place, independent of the deployment it waits for. */
  flagPlace?: string,
  /** Present until the owner confirms a move or the flag returns. */
  flagPlaceBefore?: string,
};

/**
 * - `blocks`: it must not be taken like this.
 * - `matters`: it should be repaired.
 * - `small`: it can stay, also beside the word `clear`.
 */
export type Weight = "blocks" | "matters" | "small";

/** What an account's tool says about its limits. Orchard keeps it in memory only. */
export type WhatIsLeft = {
  /** In the tool's order. Empty if nobody knows. Then `why` says so, or it is being read. */
  limits: Array<LeftOf>,
  /** The tool said something else that can matter, and Orchard does not know what it means. */
  more: boolean,
  /**
   * Orchard asks the tool right now, and nobody waits for that. Pages hear when it is done, like
   * of any change. What stands here meanwhile is from the last time.
   */
  reading: boolean,
  /**
   * When Orchard asked, also without an answer that it understands. Absent if it did not,
   * because the account is not ready or its tool does not say this.
   */
  readAt?: string,
  why?: string,
};

/**
 * Who accepts the results of each workflow in a project, as the owner set it. Without a setting
 * the owner does.
 */
export type WhoAccepts = {
  /** The newest one of each workflow, also one that was taken back. */
  settings: Array<AcceptSetting>,
  /**
   * The Lead may do something else without a tap, such as an action of an artifact or opening a
   * pull request. Another Lead or none ends that, like what this one may accept.
   */
  leadActs: boolean,
  /**
   * Absent also if the project has no Lead. As long as it is there, every result comes to the
   * owner, whatever they set.
   */
  onlyByTap?: OnlyByTap,
};

/** Who may trigger an action without asking the owner. An agent that may not leaves a draft. */
export type WhoMay = "owner" | "lead" | "worker" | "by_itself";

/**
 * Whose repository the branch of a pull request is in. In the project's `place` only people
 * with the right to do so can push. An `own_copy` belongs to the same owner, and anybody can
 * have an `others_copy`.
 */
export type Whose = "place" | "own_copy" | "others_copy";

/** Nothing of it happens before the owner sends it, or a right of theirs covers it. */
export type Wish = {
  /** Send it back to decline it. */
  id: string,
  by: WishBy,
  state: WishState,
  at: string,
  /** The words of the agent. */
  why?: string,
  /**
   * Why nobody can send it any more, or why it waits for the owner although they gave a right
   * for it.
   */
  problem?: string,
  /** It happens without a tap as soon as everything is accepted, unless something speaks against it. */
  allowed?: boolean,
};

/**
 * Who wants to open a pull request. `rule` means that nobody asked: a right of the owner lets it
 * happen by itself, and something spoke against it.
 */
export type WishBy = "agent" | "lead" | "rule";

/**
 * - `waits`: not all of the task is accepted yet.
 * - `asks`: the owner can send it now, or decline it.
 * - `old`: the work or the way it is opened is another one since. Nobody can send it.
 */
export type WishState = "waits" | "asks" | "old";

export type WishToSend = {
  /** Send it back. */
  id: string,
  by: WishBy,
  /** Which of `title`, `text` and `draft` are theirs. The owner sees them marked as such. */
  gave: Array<string>,
  /** What Orchard proposes without it. */
  ownTitle: string,
  ownText: string,
  ownDraft: boolean,
  why?: string,
  /** Why it waits for the owner although they gave a right for it. */
  problem?: string,
};

export type WishedIn = {
  initiativeId: string,
  name: string,
};

export type With = "lead" | "owner";

/** `GET /api/drafts/{number}` has all of it. */
export type WithDraft = {
  number: number,
  title: string,
  tool: string,
};

/**
 * The owner handed the thread over up to its message `newest`, for the Lead to read and not as an
 * instruction.
 */
export type WithThread = {
  threadId: string,
  /** `Thread.begins`. */
  begins: string,
  newest: number,
};

export type WithdrawMerge = {
  requestId: string,
  number: number,
  taskId: string,
};

export type WithoutMerge = {
  says: string,
  /**
   * The phase does not start by itself like this. `false` if the owner started an earlier
   * phase that it builds on with the same thing on screen. It holds back no tap.
   */
  asksFirst: boolean,
};

/** What somebody said about a point outside Orchard. */
export type Word = {
  /** The highest one on screen goes back with what the owner says. */
  number: number,
  by: SaidBy,
  point: Point,
  reached: boolean,
  /** The accepted result it is about. */
  resultId: string,
  /** When this answer was given first, and when it was last read. */
  at: string,
  readAt: string,
  /** Its source can still be read. A yes counts only then, and always if it is the owner's. */
  fresh: boolean,
  /** What it was read from, or the owner's note. */
  proof: string,
  /** The connector or the owner. */
  name?: string,
  flag?: string,
  /** How far the flag is on, in the connector's words. */
  onFor?: string,
};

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
  /**
   * Markdown a new brief starts from. Present exactly if an agent designs in this workflow. Then the
   * owner writes only this.
   */
  briefTemplate?: string,
  /** What it leaves to the owner of each task, all of it off. Absent if that is nothing. */
  optional?: Array<Optional>,
};

/** One text, or one list of names, of a workflow or of a skill that it names. */
export type WorkflowChange = {
  /** Where it is, such as `workflow`, `phases`, `Implement`, `purpose`. */
  place: Array<string>,
  /** Absent if it is new. */
  was?: string,
  /** Absent if it is gone. */
  now?: string,
};

export type WorkflowCopy = {
  scope: string,
  revision: number,
  source: string,
  flow: Workflow,
  stepIds: Array<string>,
  removable: Array<string>,
  changes: Array<WorkflowChange>,
  target?: string,
  blocked?: string,
};

export type WorkflowPhase = {
  name: string,
  purpose: string,
  proof: string,
  readOnly: boolean,
  skills: Array<string>,
  actions?: Array<ActionRow>,
  /**
   * The name of the phase that it belongs to. What is called a phase here is a step of it. Absent if
   * the workflow is a flat list.
   */
  partOf?: string,
  /**
   * Present if the agent of that phase does it, in one conversation with the other steps there that
   * have this. Any other step has an agent of its own.
   */
  sharesAgent?: boolean,
  /** Reviews the same commit as the other steps of its phase. */
  parallel?: boolean,
  /** Present if it comes before the approval: it designs, or reviews a design. */
  designs?: boolean,
  /** Present if it is the independent review, which ends with a word. */
  review?: boolean,
  /** Present if it or its phase is off until the owner switches it on for a task. */
  optional?: boolean,
  /**
   * Whom the workflow suggests to accept its result. Absent if that is the owner. It
   * counts only once the owner chose it for a project.
   */
  accept?: SuggestedAccept,
};

/** How many tasks that are not over use a workflow. One that no such task uses is left out. */
export type WorkflowUse = {
  workflow: string,
  tasks: number,
  /**
   * So many of them keep another text of it than a new task gets, because it changed since they
   * were made. A task never changes its own.
   */
  earlier: number,
};

/** What rules of the owner allow at an artifact as soon as it is linked to a task. */
export type WouldAct = {
  byItself: Array<ActsThen>,
  /** What the owner's rules let the Lead trigger without asking. */
  lead: Array<ActsThen>,
  /** What the owner's rules let a worker trigger without asking. */
  worker: Array<ActsThen>,
  endsYes?: boolean,
};

/** What Continue would bring into the work with one `newerBase`. It is refused if nobody can tell. */
export type WouldBring = {
  /** The branch as the owner knows it. */
  branch: string,
  /** How many commits the work does not have yet. With 0 there is nothing to bring in. */
  commits: number,
  /** The files that would not fit. The next worker would get both sides and solve that. */
  conflicts: Array<string>,
  /**
   * Files with work of this task that was merged there and taken out again. The work would
   * lose it too.
   */
  takenBack: Array<string>,
};

/** Something that waits only because a person has to do it. Without that it would go on by itself. */
export type WouldGoOn = {
  /** These two go back as `ThenShown`. */
  id: string,
  about: string,
  taskId: string,
  /** Of the task. */
  title: string,
  says: string,
  asksAgain?: boolean,
};

/** Starts the agent with the same tap, unless one is at work. Then the message waits for it. */
export type WriteInThread = {
  requestId: string,
  /** Left out, the tap only starts an agent for the messages that have no answer. */
  text?: string,
  /** The account that this may start, which can be another one than before. */
  accountId: string,
  /**
   * `Account.signedIn` on screen. Not compared if an agent was at work, because nothing
   * starts. The same goes for `asks`.
   */
  signedIn?: string,
  asks?: Asks,
  /** `Thread.run` on screen, and whether it was at work. */
  generation: number,
  working: boolean,
  /** `Thread.newest` on screen. */
  newest: number,
  /** Both as in `Note`. Only with a text and to an agent at work. */
  interrupt?: boolean,
  steer?: boolean,
};

/** Starts the Lead with the same tap, unless it is at work. Then the message waits for it. */
export type WriteToLead = {
  requestId: string,
  /** Left out, the tap only starts the Lead for the messages that have no answer. */
  text?: string,
  /** Hands over a thread with the text, which it then needs. The text is the wish. */
  thread?: UpTo,
  /** Goes with the text, as it stood on screen. */
  about?: About,
  /** With a text: the open initiative of the project in which the owner wants it. */
  initiative?: string,
  /**
   * With a text: one that the same tap makes for it, or nothing happens. Not together with
   * `initiative`.
   */
  newInitiative?: NewAim,
  /**
   * The Lead gets this draft of a connected tool to read, and it waits for the owner no more.
   * Without a text the message says to make a task of it.
   */
  draft?: number,
  /** The Lead's account, which this may start. */
  accountId: string,
  /** `Account.signedIn` on screen. Not compared if the Lead was at work, because nothing starts. */
  signedIn?: string,
  /** The Lead's newest generation on screen, or 0, and whether it was at work. */
  generation: number,
  working: boolean,
  /** The last message on screen, or 0. */
  newest: number,
  /**
   * The last `LeadMark.n` below that message. Absent if there is none. It says what the Lead
   * still gets.
   */
  mark?: number,
  /** As in `AskLead`. */
  pause?: number,
  /** Both as in `Note`. Only with a text or a draft, and to a Lead at work. */
  interrupt?: boolean,
  steer?: boolean,
};

/** Only without `AfterDraft.still`. */
export type YesAfterDraft = {
  requestId: string,
  /** `ArtifactSummary.version` on screen. The yes is for that one alone. */
  version: string,
  /** A hold that came after this reading ends the tap, even if it has since been lifted. */
  reading?: number,
  /** `AfterDraft.again` on screen. The yes ends once it was a draft more often. */
  again: number,
  /**
   * `AfterDraft.by_itself` as on screen. If something else can happen by itself then, the Host
   * refuses. Absent like an empty list.
   */
  byItself?: Array<ActsThen>,
};

/** Both from `MayDraft`, as they were on screen. If one is another one now, the tap is outdated. */
export type YesToDrafts = {
  says: string,
  shown: string,
};

/** The words of each state, and what holds one. For `known.ts`. */
export const KNOWN: { readonly [type: string]: readonly string[] | { readonly [field: string]: string } } = {
  About: { kind: "AboutKind" },
  AboutKind: ["task", "question", "result", "artifact"],
  AcceptBrief: { closes: "SeenRequest", stops: "SeenWorker", startsItself: "ByItself" },
  AcceptBy: { who: "AcceptWho", needs: "AcceptNeed" },
  AcceptNeed: ["checks_passed", "independent_review"],
  AcceptProposal: { flags: "AwaitedFlag", starts: "LineStart", usual: "UsualAgent", checksAccept: "CheckedStep", drafts: "YesToDrafts", optional: "LineOptional" },
  AcceptSetting: { phases: "AcceptBy", since: "SinceSet", changes: "WorkflowChange" },
  AcceptWho: ["owner", "lead_when_sure"],
  AcceptanceAction: { conditions: "Condition" },
  AcceptanceEffect: { fact: "AcceptanceFact" },
  AcceptanceFact: { kind: "AcceptanceKind", then: "AcceptanceAction" },
  AcceptanceKind: ["action", "start", "finish", "exposure", "open", "draft", "add", "merge", "queued", "auto_merge", "uncertain", "merged", "send", "send_draft"],
  Account: { kind: "AccountKind", billed: "Billed", budget: "Budget", starts: "Starts", cannot: "Cannot", kept: "KeptAnswer", limit: "UsageLimit", waitingAtLimit: "LimitWait", atLimit: "LimitChoice", keeps: "KeepsRest", byUse: "PaidByUse" },
  AccountKind: ["stand_in", "codex", "antigravity", "claude"],
  ActOnArtifact: { input: "InputValue", byItself: "ActsThen" },
  ActionBy: ["owner", "agent", "lead", "kind", "rule"],
  ActionComparison: { rows: "ActionRow" },
  ActionRule: { who: "WhoMay", conditions: "Condition", input: "InputLimit", again: "Again", kept: "KeptForPerson" },
  ActionState: ["asks", "declined", "outdated", "running", "asked", "did", "refused", "unsure", "did_not"],
  ActsThen: { who: "WhoMay" },
  AfterAcceptance: { accept: "AcceptanceEffect", onlyAccept: "AcceptanceEffect", send: "AcceptanceEffect", sendDraft: "AcceptanceEffect" },
  AfterDraft: { byItself: "ActsThen" },
  AfterLimit: { next: "NextAtLimit", step: "LimitStep", asks: "Asks" },
  Agent: { asks: "Asks" },
  AgentDoes: ["command", "read", "edit", "search", "call", "plan", "helper", "thought", "other"],
  AgentStep: { does: "AgentDoes", state: "AgentStepState", edits: "AgentEdit", plan: "AgentTodo" },
  AgentStepState: ["running", "done", "failed"],
  AgentTodo: { state: "AgentStepState" },
  AllowEarlier: { links: "EarlierLink" },
  Allowing: { starts: "StartsThen", goesOn: "GoesOnThen" },
  AllowsDrafts: { reviews: "HandleReviews" },
  AlwaysNeedsPerson: { action: "KeptAction" },
  Answer: { continues: "Continues", more: "MoreAnswer" },
  AnswerKind: ["decision", "interpretation"],
  Answered: { kind: "AnswerKind" },
  Approval: { reviews: "HandleReviews", access: "LinkChoice", effects: "AcceptanceFact", closes: "SeenRequest", stops: "SeenWorker", startsItself: "ByItself", optional: "ChosenOptional", rollouts: "ReadPlan", drafts: "YesToDrafts", changes: "ReadChanges" },
  ApprovalPlan: { copies: "ApprovalCopy", effects: "AcceptanceEffect" },
  ArchiveBlocked: { halfSent: "UnfinishedRequest", flags: "WatchedFlag" },
  ArchiveProject: { stops: "SeenWorker", pullRequests: "SeenPullRequest" },
  ArchivedProject: { identity: "ProjectIdentity" },
  Archiving: { running: "RunsNow", pullRequests: "OpenRequest", waitedForBy: "TaskTitle", halfSent: "UnfinishedRequest", flags: "WatchedFlag" },
  Artifact: { entries: "ArtifactEntry", news: "ArtifactNews", can: "KindAction", actions: "ArtifactAction", rules: "RuleHere", kindFields: "KindField", contains: "ChangeThere", rulesRest: "RulesRest", kept: "KeptForPerson", panel: "PanelAt", byItself: "ActsThen", afterDraft: "AfterDraft", mergeOffer: "MergeOffer", hold: "MergeHold", state: "ArtifactState", fields: "ArtifactField", steps: "ArtifactStep", links: "ArtifactLink" },
  ArtifactAction: { input: "InputValue", state: "ActionState", by: "ActionBy", request: "AskedOutside" },
  ArtifactField: { type: "FieldType", tone: "Tone" },
  ArtifactLink: { wants: "Wanted", by: "ActionBy", byItself: "ActsThen", lead: "ActsThen", worker: "ActsThen", madeBy: "MadeBy", access: "TaskAccess" },
  ArtifactNews: { entry: "ArtifactEntry", request: "AskedNews" },
  ArtifactState: ["new", "known", "unknown", "gone"],
  ArtifactSummary: { state: "ArtifactState", fields: "ArtifactField", steps: "ArtifactStep", links: "ArtifactLink" },
  AskedNews: { state: "AskedState" },
  AskedOnce: { state: "AskedState", why: "AskedWhy" },
  AskedOutside: { state: "AskedState", tries: "AskedOnce", why: "AskedWhy", stopped: "AskedStop" },
  AskedState: ["sending", "asked", "running", "happened", "failed", "no_answer"],
  AskedStop: ["new_version", "real", "condition", "no_rule", "last_try", "kind", "place", "rule", "settled"],
  AskedWhy: ["real", "flaky", "unknown", "silent", "unended", "passed"],
  Becomes: { byItself: "ActsThen" },
  BeginWithLead: { project: "FreshProject", thread: "UpTo", newInitiative: "NewAim", asks: "Asks" },
  Billed: ["plan", "by_use", "nobody", "unknown"],
  BringBack: { access: "LinkChoice" },
  Budget: ["not_set", "no_limit", "left", "spent"],
  BudgetChoice: ["not_set", "no_limit"],
  Bundle: { later: "BundlePart" },
  BundlePart: { part: "PartKind" },
  Bundles: { refused: "Refused", attached: "Bundle" },
  ByItself: { choices: "StepChoice", agents: "StepAgent", phases: "SeenWorker", before: "StartsShown", asks: "Asks", checksShown: "CheckCommand" },
  ChangeAnswer: { became: "FindingBecame" },
  ChangeDecisions: { rows: "ChangeDecision" },
  ChangeFacts: { pullRequest: "SentPullRequest", afterAcceptance: "AfterAcceptance", afterEnding: "AfterAcceptance", afterApproval: "AfterAcceptance", leftOut: "LeftOut", rest: "Rest", wish: "Wish", saidNo: "SaidNo" },
  ChangeFinding: { found: "Finding", chosen: "FindingChosen", answer: "ChangeAnswer" },
  ChangeLink: { wants: "Wanted", byItself: "ActsThen", lead: "ActsThen", worker: "ActsThen" },
  ChangeProject: { checks: "CheckCommand", was: "SettingsShown" },
  ChangeReview: { word: "ReviewWord", scope: "ReviewScope", findings: "ChangeFinding" },
  ChangeState: ["waits", "working", "yours", "accepted", "merged", "out"],
  ChangeThere: { is: "ContainsIt" },
  ChangedName: { becomes: "FileKind" },
  Changes: { files: "FileChange", more: "ChangedName" },
  Chart: { kind: "ChartKind" },
  ChartKind: ["line", "bar"],
  Check: { state: "CheckState" },
  CheckNews: { state: "CheckState" },
  CheckState: ["waiting", "running", "pass", "fail", "cancelled", "skipped", "unknown"],
  CheckThen: { state: "CheckState" },
  Checkout: { checks: "CheckCommand", howToTry: "HowToTry" },
  ChosenBefore: { asks: "Asks" },
  ChosenOptional: { part: "OptionalPart" },
  ClearStorage: { of: "ClearThis" },
  ClearThis: { is: "Clears" },
  Clearable: { is: "Clears" },
  Clears: ["downloads", "copy"],
  Complete: { open: "SeenTask", unchecked: "SeenTask" },
  CompletionWarning: { open: "WarnedTask", unchecked: "WarnedTask" },
  ConfirmPlace: { byItself: "ActsThen" },
  ContainsIt: ["yes", "no", "cannot_tell"],
  Continue: { asks: "Asks" },
  Continues: { asks: "Asks" },
  CouldWait: { step: "StepKind", not: "CannotWait" },
  CreateChoice: { who: "WhoMay" },
  DecideChanges: { picks: "ChangePick" },
  Decided: { kind: "ResultVerdict", byChecks: "ByChecks", checks: "CheckThen", reviews: "ReviewThen" },
  Delivery: { state: "DeliveryState" },
  DeliveryState: ["waiting", "delivered", "failed"],
  Design: { revisions: "RevisionLine", latest: "DesignRevision", publication: "Publication", edit: "DesignEdit", untouched: "Untouched" },
  DesignFinding: { found: "Finding", answer: "FindingAnswer" },
  DesignReview: { word: "ReviewWord", findings: "DesignFinding" },
  DesignVersion: { reviews: "RunOfTask", wrote: "RunOfTask", review: "DesignReview" },
  Designing: { brief: "DesignRevision", versions: "DesignVersion", accepted: "Publication", design: "DesignRevision" },
  Downloads: { preparing: "Preparing" },
  Draft: { mentions: "Mentions" },
  DropTask: { stops: "SeenWorker" },
  EndDoes: ["take_out", "keep", "is_live", "delete"],
  EndFlag: { does: "EndDoes" },
  EndPlace: { is: "PlaceIs" },
  Ending: ["finished", "asked", "stopped", "failed", "lost"],
  Evidence: { file: "EvidenceFile", before: "EvidenceFile", chart: "Chart" },
  EvidenceFile: { sort: "EvidenceSort" },
  EvidenceSort: ["picture", "video", "text", "table", "data", "page"],
  Fate: { state: "FateState" },
  FateState: ["waits", "got", "read", "unsure", "may_work", "unknown", "taken_back"],
  FieldType: ["number", "choice", "time", "yes_no", "text", "long_text", "link"],
  FileChange: { becomes: "FileKind" },
  FileHolds: ["ordinary", "program", "link", "submodule"],
  FileKind: ["program", "ordinary", "link"],
  FileWas: ["added", "changed", "removed"],
  Finding: { weight: "Weight", place: "FoundAt" },
  FindingAnswer: { became: "FindingBecame" },
  FindingBecame: ["repaired", "not_followed", "answered"],
  FindingChoice: ["follow", "set_aside", "ask"],
  FindingChosen: { choice: "FindingChoice" },
  FinishPullRequest: { shown: "SendingShown", byItself: "ActsThen" },
  FlagEnd: { outOfCode: "StepIs", deleted: "StepIs", can: "EndDoes", places: "EndPlace", delete: "DeleteFlag" },
  FolderKind: ["bundle", "pack", "kind"],
  FolderRead: { at: "ReadAt" },
  Folders: { folders: "OneFolder" },
  Found: { found: "FoundArtifact" },
  FreshProject: { checkout: "Checkout" },
  FromYou: ["everywhere", "place"],
  GoOn: { starts: "SeenStart" },
  HelpKind: ["clarification", "decision", "permission", "dependency", "environment", "failure"],
  HelpRequest: { kind: "HelpKind", state: "HelpState", with: "With", options: "HelpOption", original: "Original", answer: "Answered", corrected: "Corrected" },
  HelpState: ["open", "answered", "closed"],
  How: ["observe", "batch", "wake"],
  InPause: { waits: "SeenWorker" },
  Inbox: { items: "InboxItem", sorted: "Sorted", lines: "InboxLine", proposals: "ListWaits", paused: "WaitsThere", earlier: "EarlierPublication" },
  InboxItem: { section: "Section", kind: "InboxKind", unreviewed: "Unreviewed", step: "LatestStep" },
  InboxKind: ["question", "result", "stopped", "continue", "accept_brief", "approve_design", "start", "working", "waiting", "lead_answered", "done", "branch", "pull_request", "action", "news", "wish", "to_open", "rollout", "to_settle", "to_merge"],
  InboxLine: { of: "LineOf", priority: "Priority" },
  Incoming: { id: "VersionOf", whose: "Whose", files: "TheirFile", earlier: "EarlierReview" },
  Initiative: { warning: "CompletionWarning", rulesRest: "RulesRest", priority: "Ranked", state: "InitiativeState", running: "RunningWorker" },
  InitiativeState: ["empty", "under_way", "asks", "open_again", "completing", "completed"],
  InitiativeSummary: { priority: "Ranked", state: "InitiativeState", running: "RunningWorker" },
  KeptAction: ["start", "accept", "push", "open", "answer", "merge", "flag", "outside"],
  KeptAt: ["workflow", "task", "space", "project", "initiative"],
  KeptForPerson: { action: "KeptAction", level: "KeptAt" },
  Kind: { finds: "KindFinds", fields: "KindField", entries: "KindEntry", events: "KindEvent", actions: "KindAction", people: "ChosenPerson", uses: "KindUse", settings: "KindSetting", override: "KindOverride", place: "KindPlace", parts: "KindParts", newer: "Kind" },
  KindAction: { input: "KindInput", suggests: "Condition", always: "Condition", possibleIf: "Condition", choices: "KindChoice", fixed: "FixedInput", starts: "InputValue", later: "KindLater" },
  KindChoice: { conditions: "Condition" },
  KindEvent: { suggests: "How" },
  KindField: { type: "FieldType" },
  KindInput: { type: "FieldType" },
  KindOverride: { rests: "OverrideProblem" },
  KindSetting: { from: "FromYou" },
  Kinds: { refused: "Refused", attached: "Kind" },
  LatestStep: { kind: "LogKind" },
  Lead: { status: "LeadStatus", waiting: "Message", asks: "Asks", run: "Run" },
  LeadMark: { what: "MarkKind", was: "Agent", now: "Agent" },
  LeadMessage: { from: "With", marks: "LeadMark", state: "TalkState", fate: "Fate", thread: "WithThread", about: "About", initiative: "WishedIn", draft: "WithDraft", ran: "Ran" },
  LeadOffer: { with: "With" },
  LeadShown: { asks: "Asks" },
  LeadStatus: ["idle", "working", "stopped"],
  LeaveOut: { rest: "Rest", effects: "AcceptanceFact" },
  LeavePullRequest: { shown: "SendingShown" },
  LeftOf: { pace: "Pace" },
  LetMove: { rollouts: "ReadPlan" },
  LetRulesAct: { tasks: "RestShown" },
  LimitChoice: { backups: "LimitBackup", step: "LimitStep", asks: "Asks" },
  LimitStep: ["reset", "lighter", "backup"],
  LineOf: ["item", "initiative", "list", "lead", "thread", "draft"],
  LineOptional: { chosen: "ChosenOptional" },
  LineStart: { choices: "StepChoice", agents: "StepAgent", kind: "AccountKind", asks: "Asks" },
  LinkArtifact: { wants: "Wanted", byItself: "ActsThen", lead: "ActsThen", worker: "ActsThen" },
  LogKind: ["said", "ran", "edited", "orchard", "room", "problem"],
  LogLine: { kind: "LogKind", step: "AgentStep" },
  LogReading: { says: "LogsWere" },
  LogsWere: ["reads", "clear", "found", "cannot_tell"],
  LookAtRule: { who: "WhoMay", conditions: "Condition", input: "InputLimit", again: "Again" },
  MarkKind: ["refreshed", "changed"],
  MayCreate: { choices: "CreateChoice", now: "MayCreateNow" },
  MayCreateNow: { who: "WhoMay", kept: "KeptForPerson" },
  MayDraft: { kept: "KeptForPerson" },
  Measured: { uses: "StorageUse", clearable: "Clearable" },
  MergeHold: { own: "OwnHold" },
  MergeOffer: { reviews: "MergeReviewStep" },
  MergeReview: { changes: "Changes", evidence: "Evidence" },
  Message: { kind: "MessageKind", check: "CheckNews", fate: "Fate" },
  MessageKind: ["decision", "interpretation", "note", "check", "design", "question", "artifact"],
  Models: { models: "OfferedModel" },
  MoveRollout: { does: "RolloutDoes" },
  NamedChanges: { changes: "NamedChange", out: "ChangeOut" },
  NeedsNoPerson: { shown: "ThenShown", lets: "ThenShown" },
  NeedsPerson: { action: "KeptAction", here: "KeptHere", above: "KeptForPerson" },
  NewProject: { checks: "CheckCommand", howToTry: "HowToTry" },
  NewWait: { step: "StepKind", until: "Point" },
  NewsState: ["held", "waiting", "given", "settled", "dismissed"],
  NextAtLimit: ["goes_on", "taps", "asks"],
  NextTry: { is: "TryStep" },
  NotPassed: { state: "CheckState" },
  NumberIs: ["good", "between", "crossed", "unknown"],
  OlderChecks: { checks: "CheckCommand" },
  OnlyByTap: ["plan", "spent", "no_budget", "account_asks", "lead_asks", "check_sign_in"],
  Optional: { part: "OptionalPart", advice: "OptionalAdvice" },
  OptionalPart: ["phase", "step"],
  Original: { options: "HelpOption" },
  OtherReview: { chosen: "FindingChosen" },
  OverrideLook: { problems: "OverrideProblem", atOnce: "TaskAtOnce" },
  Pace: { is: "PaceIs" },
  PaceIs: ["under", "on", "over"],
  Pack: { from: "PackFrom", skills: "Skill", workflows: "Workflow" },
  PackFrom: ["orchard", "bundle", "folder"],
  PartKind: ["extension", "kind", "connector"],
  PauseProject: { stops: "SeenWorker", waits: "SeenWorker" },
  Pausing: { running: "RunsNow", starts: "StartsThen", goesOn: "GoesOnThen", sendings: "SendingThen", actions: "WouldGoOn", stoppedRepairs: "StoppedRepair" },
  Phase: { status: "PhaseStatus", history: "Run", checks: "Check", evidence: "Evidence", waiting: "Message", takenUp: "Message", chosenBefore: "ChosenBefore", leadAcceptsIf: "AcceptNeed", startsWithout: "WithoutMerge", goesOn: "GoesOn", afterLimit: "AfterLimit", tries: "Tries", run: "Run", save: "Save", result: "PhaseResult", delivery: "Delivery", waitsFor: "PhaseWait", sameAgent: "RunOfTask" },
  PhaseLine: { status: "PhaseStatus" },
  PhaseResult: { decision: "Decided", offer: "LeadOffer", requestChecks: "RequestChecks", testIt: "TestIt", review: "Reviewed", outside: "OutsideClaim", findings: "Finding", steered: "Steered" },
  PhaseStatus: ["blocked", "ready", "working", "asks", "stopped", "continue", "result", "done", "left_out", "waits"],
  PhaseWait: { on: "WaitsOn" },
  PlaceIs: ["runs", "not_yet", "taken_back", "unknown"],
  PlanLogs: { agents: "LogAgent" },
  PlannedAgent: { asks: "Asks" },
  Point: ["design_approved", "accepted", "merged", "flag_some", "flag_everyone", "done"],
  PointRead: ["reached", "not_yet", "unknown", "dropped", "no_flag"],
  Preview: { howToTry: "HowToTry", state: "PreviewState" },
  PreviewState: ["starting", "open", "stopping", "ended"],
  Priority: ["low", "normal", "high", "urgent"],
  PriorityFrom: ["own", "initiative", "project", "nobody"],
  Problem: ["signed_out", "forbidden", "not_found", "invalid", "outdated", "blocked", "busy", "failed"],
  Project: { identity: "ProjectIdentity", priority: "Ranked", checks: "CheckCommand", upstream: "Upstream", howToTry: "HowToTry", proposedToTry: "ProposedToTry", lead: "Lead", agent: "Agent", olderChecks: "OlderChecks", paused: "Paused", runningCheck: "RunningCheck" },
  ProjectIcon: ["box", "rocket", "globe", "bolt", "shield", "mountain", "card", "flask", "leaf", "book", "wrench", "chart", "star", "compass", "terminal", "heart", "camera", "music", "home", "folder"],
  ProjectIdentity: { icon: "ProjectIcon" },
  Proposal: { state: "ProposalState", tasks: "ProposalLine", checks: "CheckCommand", flags: "AwaitedFlag", drafts: "ProposalDraft", message: "ListFor", decision: "ProposalDecision" },
  ProposalLine: { workflow: "ProposalWorkflow", waits: "ProposalWait", limits: "ActionComparison", priority: "Priority", starts: "ProposalStarts", cameFrom: "CameFrom", untouched: "Untouched", optional: "Optional" },
  ProposalStarts: { suggestedModels: "SuggestedModel", agents: "PlannedAgent" },
  ProposalState: ["open", "accepted", "declined"],
  ProposalWait: { until: "Point" },
  ProposalWorkflow: { phases: "WorkflowPhase", packFrom: "PackFrom" },
  ProposedToTry: { howToTry: "HowToTry" },
  PullRequest: { sends: "Sends", changes: "Changes", leaves: "LeftBranch", stays: "StaysThere", create: "KindAction", wish: "WishToSend", instead: "SendingShown" },
  Ran: { asks: "Asks", models: "Model" },
  Ranked: { level: "Priority", from: "PriorityFrom" },
  ReadChanges: { named: "ReadChange", out: "ReadChangeOut" },
  ReadPlan: { reader: "Agent" },
  Refusal: { error: "Problem", archiveBlocked: "ArchiveBlocked" },
  Refused: { what: "FolderKind" },
  RenewChecks: { checks: "CheckCommand", was: "CheckCommand" },
  Reopen: { closes: "SeenRequest", saves: "SeenSave", opens: "SeenInitiative", design: "SeenDesign", findings: "SendFindings", continues: "Continues" },
  Repository: { checks: "CheckCommand", howToTry: "HowToTry" },
  ResultDecision: { checks: "SeenCheck", effects: "AcceptanceFact", decision: "Verdict", findings: "SendFindings", continues: "Continues", sends: "SendsThen" },
  ResultVerdict: ["accepted", "sent_back"],
  Review: { id: "VersionOf", whose: "Whose" },
  ReviewConversation: { comments: "ArtifactEntry" },
  ReviewRepair: { earlier: "EarlierRepairResult" },
  ReviewScope: ["inside", "outside", "unknown"],
  ReviewText: { parts: "ReviewPart" },
  ReviewThen: { word: "ReviewWord" },
  ReviewWord: ["clear", "findings"],
  Reviewed: { word: "ReviewWord", scope: "ReviewScope" },
  Rollout: { state: "RolloutState", steps: "RolloutStep", numbers: "RolloutNumber", moves: "RolloutMove", can: "RolloutDoes", asks: "RolloutAsks", end: "FlagEnd", kept: "KeptForPerson", logs: "RolloutLogs" },
  RolloutDoes: ["pause", "go_on", "yes", "off", "leave"],
  RolloutLogs: { readings: "LogReading", asks: "Asks" },
  RolloutNumber: { is: "NumberIs" },
  RolloutPlan: { steps: "RolloutStep", logs: "PlanLogs" },
  RolloutPlans: { plans: "RolloutPlan" },
  RolloutState: ["waits", "opens", "stands", "asks", "off", "done", "replaced", "left", "over"],
  RolloutStep: { is: "StepIs" },
  RuleEverywhere: { who: "WhoMay" },
  RuleHere: { who: "WhoMay", conditions: "ConditionHere", waitsFor: "NeededHere", from: "FromYou", kept: "KeptForPerson" },
  Rules: { rules: "ActionRule", everywhere: "RuleEverywhere" },
  RulesRest: { then: "RuleWould" },
  Run: { asks: "Asks", ending: "Ending", setAside: "SetAside", interrupted: "Interrupted", hears: "Hears", models: "Model" },
  RunChecks: { checks: "SeenCheck" },
  SaidBy: ["repository", "connector", "owner"],
  SaveWorkflow: { steps: "EditedStep" },
  SayPoint: { point: "Point" },
  Section: ["needs_you", "working", "waiting", "settled", "paused"],
  SeenCheck: { state: "CheckState" },
  SendFindings: { chosen: "FindingChosen", others: "OtherReview" },
  SendPullRequest: { sends: "Sends", instead: "SendingShown" },
  SendingState: ["sending", "half", "opened"],
  SendingThen: { shown: "SendingShown" },
  Sends: { notPassed: "NotPassed", becomes: "Becomes" },
  SendsThen: { sends: "Sends", instead: "SendingShown" },
  SentPullRequest: { shown: "SendingShown", state: "SendingState", left: "LeftBranch", becomes: "Becomes", stands: "Stands" },
  SetAccepts: { phases: "AcceptBy", was: "SeenSetting" },
  SetAgent: { agent: "Agent", was: "Agent" },
  SetAtLimit: { then: "ThenAtLimit" },
  SetBudget: { budget: "BudgetChoice", was: "Budget", starts: "SeenStart", goesOn: "SeenWorker" },
  SetHowToTry: { howToTry: "HowToTry", was: "HowToTry" },
  SetIdentity: { identity: "ProjectIdentity", was: "ProjectIdentity" },
  SetLead: { was: "LeadShown", asks: "Asks" },
  SetMayCreate: { who: "WhoMay" },
  SetPlan: { waits: "NewWait" },
  SetPriority: { was: "Priority", priority: "Priority" },
  SetRule: { who: "WhoMay", conditions: "Condition", input: "InputLimit", again: "Again" },
  SetStarts: { starts: "Starts", byUse: "PaidByUse" },
  SetUpstream: { upstream: "UpstreamAt", was: "UpstreamAt" },
  SettingsShown: { checks: "CheckCommand" },
  SinceSet: ["same", "changed", "gone"],
  SortInbox: { sorted: "Sorted" },
  Sorted: ["blocking", "priority", "oldest"],
  Speaker: ["owner", "agent"],
  Stands: ["open", "closed", "merged"],
  Start: { asks: "Asks" },
  StartByItself: { choices: "StepChoice", agents: "StepAgent", phases: "SeenWorker", before: "StartsShown", asks: "Asks", checksShown: "CheckCommand" },
  StartPreview: { howToTry: "HowToTry" },
  StartReview: { id: "VersionOf", asks: "Asks" },
  StartThread: { asks: "Asks" },
  Starts: ["ask", "balanced"],
  StartsItself: { upcoming: "StepPlan", agents: "PlannedAgent", asks: "Asks" },
  Steered: { word: "SteeredWord" },
  SteeredWord: ["yes", "unknown"],
  StepAgent: { asks: "Asks" },
  StepIs: ["over", "now", "next"],
  StepKind: ["designing", "phase", "merging"],
  StepPlan: { asks: "Asks" },
  Storage: { disk: "DiskNow", measured: "Measured", cleared: "Cleared" },
  StorageOf: ["projects", "working", "record", "kept", "downloads", "copies", "before", "other"],
  StorageUse: { is: "StorageOf" },
  SuggestedAccept: { by: "SuggestedWho", needs: "AcceptNeed" },
  SuggestedWho: ["lead_when_sure", "lead"],
  TakeUpTask: { opens: "SeenInitiative" },
  TalkState: ["waits", "with_lead", "answered"],
  Task: { design: "Design", phaseDetails: "Phase", requests: "HelpRequest", artifacts: "TaskArtifact", rollouts: "Rollout", plan: "TaskPlan", kept: "KeptForPerson", limits: "ActionComparison", startsItself: "StartsItself", startsBefore: "StartsShown", changes: "TaskChange", namesChanges: "NamedChanges", behind: "Behind", cameFrom: "CameFrom", review: "Review", rulesRest: "RulesRest", designing: "Designing", optional: "Optional", offSteps: "OffStep", suggestedModels: "SuggestedModel", rolloutPlans: "RolloutPlans", changeReviews: "ChangeReview", drafts: "AllowsDrafts", reviewRepairs: "ReviewRepair", phases: "PhaseLine", stage: "TaskStage", waits: "WaitLine", priority: "Ranked", changesMerged: "ChangesMerged", pullRequest: "SentPullRequest", afterAcceptance: "AfterAcceptance", afterEnding: "AfterAcceptance", afterApproval: "AfterAcceptance", leftOut: "LeftOut", rest: "Rest", wish: "Wish", saidNo: "SaidNo" },
  TaskArtifact: { artifact: "ArtifactSummary", held: "ArtifactNews", waiting: "ArtifactNews", proposal: "TaskAccess", conversations: "ReviewConversation" },
  TaskChange: { state: "ChangeState", stage: "TaskStage", pullRequest: "SentPullRequest", afterAcceptance: "AfterAcceptance", afterEnding: "AfterAcceptance", afterApproval: "AfterAcceptance", leftOut: "LeftOut", rest: "Rest", wish: "Wish", saidNo: "SaidNo" },
  TaskPlan: { waits: "Wait", words: "Word", dropped: "DroppedTask" },
  TaskStage: ["open", "on_its_way", "done", "dropped"],
  TaskSummary: { phases: "PhaseLine", stage: "TaskStage", waits: "WaitLine", priority: "Ranked", changesMerged: "ChangesMerged" },
  TheirFile: { was: "FileWas", holds: "FileHolds" },
  ThenAtLimit: { step: "LimitStep", asks: "Asks" },
  Thread: { status: "LeadStatus", place: "ThreadPlace", run: "Run", became: "Became", handedTo: "HandedTo", reads: "FolderRead" },
  ThreadMessage: { from: "Speaker", state: "TalkState", fate: "Fate", read: "ReadAt" },
  ThreadPlace: ["yours", "working", "snoozed", "settled"],
  Tone: ["good", "warn", "bad"],
  ToolAnswer: { account: "Account" },
  Trial: { check: "CheckCommand", state: "CheckState" },
  Tries: { all: "Try", next: "NextTry" },
  Try: { failed: "FailedCheck" },
  TryCheck: { check: "CheckCommand" },
  TryStep: ["later", "again", "interrupted", "owner"],
  UnfinishedRequest: { shown: "SendingShown", state: "SendingState" },
  Unreviewed: ["changed", "never"],
  UsualAgent: { agent: "Agent" },
  Verdict: ["accept", "only_accept", "send_back"],
  Wait: { step: "StepKind", until: "Point", reads: "PointRead" },
  WaitLine: { until: "Point" },
  Wanted: { how: "How" },
  Weight: ["blocks", "matters", "small"],
  WhatIsLeft: { limits: "LeftOf" },
  WhoAccepts: { settings: "AcceptSetting", onlyByTap: "OnlyByTap" },
  WhoMay: ["owner", "lead", "worker", "by_itself"],
  Whose: ["place", "own_copy", "others_copy"],
  Wish: { by: "WishBy", state: "WishState" },
  WishBy: ["agent", "lead", "rule"],
  WishState: ["waits", "asks", "old"],
  WishToSend: { by: "WishBy" },
  With: ["lead", "owner"],
  Word: { by: "SaidBy", point: "Point" },
  Workflow: { phases: "WorkflowPhase", optional: "Optional" },
  WorkflowCopy: { flow: "Workflow", changes: "WorkflowChange" },
  WorkflowPhase: { actions: "ActionRow", accept: "SuggestedAccept" },
  WouldAct: { byItself: "ActsThen", lead: "ActsThen", worker: "ActsThen" },
  WriteInThread: { asks: "Asks" },
  WriteToLead: { thread: "UpTo", about: "About", newInitiative: "NewAim" },
  YesAfterDraft: { byItself: "ActsThen" },
};
