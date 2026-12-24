import type { Read } from "./host.ts";
import type {
  Account, Bundles, Changes, DesignRevision, Downloads, Feedback, Id, Inbox, Initiative, InitiativeSummary, LeadMessage, LogLine, Models, NewsLine, Pack, Pausing, Plugins, Preview, Project, Proposal, PullRequest, Reader, Repository, SkillText, Task, TaskSummary, Trial, WouldBring,
} from "./types.ts";

/** One segment of an address. IDs can come from a link, so they may not climb out of theirs. */
function segment(id: Id): string {
  return encodeURIComponent(/^\.*$/.test(id) ? "_" : id);
}

export const task = (id: Id) => `/api/tasks/${segment(id)}`;
export const phase = (id: Id) => `/api/phases/${segment(id)}`;
export const request = (id: Id) => `/api/requests/${segment(id)}`;
export const project = (id: Id) => `/api/projects/${segment(id)}`;
export const leadTalk = (id: Id) => `${project(id)}/lead/messages`;
export const initiative = (id: Id) => `/api/initiatives/${segment(id)}`;
export const account = (id: Id) => `/api/accounts/${segment(id)}`;
export const plugin = (id: Id) => `/api/plugins/${segment(id)}`;

export const readers = "/api/readers";
export const reader = (id: Id) => `${readers}/${segment(id)}`;

export const read = {
  inbox: "/api/inbox" as Read<Inbox>,
  projects: "/api/projects" as Read<Project[]>,
  /** What a folder belongs to, before it is connected. */
  repository: (folder: string) => `/api/repository?folder=${encodeURIComponent(folder)}` as Read<Repository>,
  accounts: "/api/accounts" as Read<Account[]>,
  /** What an account's tool offers. The Host may ask the tool for it, so read it only where it is shown. */
  models: (id: Id) => `${account(id)}/models` as Read<Models>,
  plugins: "/api/plugins" as Read<Plugins>,
  /** The connected tools, which only read. Oldest first. */
  readers: readers as Read<Reader[]>,
  packs: "/api/packs" as Read<Pack[]>,
  skill: (pack: string, name: string) => `/api/packs/${segment(pack)}/skills/${segment(name)}` as Read<SkillText>,
  bundles: "/api/bundles" as Read<Bundles>,
  tasks: (id: Id) => `${project(id)}/tasks` as Read<TaskSummary[]>,
  allTasks: "/api/tasks" as Read<TaskSummary[]>,
  task: (id: Id) => task(id) as Read<Task>,
  /** What would be sent of a finished task. The Host asks GitHub for it. */
  pullRequest: (id: Id) => `${task(id)}/pull-request` as Read<PullRequest>,
  initiatives: "/api/initiatives" as Read<InitiativeSummary[]>,
  initiative: (id: Id) => initiative(id) as Read<Initiative>,
  /** Commands the owner tried before saving them, newest first. */
  trials: (id: Id) => `${project(id)}/trials` as Read<Trial[]>,
  /** How the owner prepares what its checks download. */
  downloads: (id: Id) => `${project(id)}/downloads` as Read<Downloads>,
  /** The result that the owner tries, or the last one. One at most, of any project. */
  previews: "/api/previews" as Read<Preview[]>,
  /** The newest ones, oldest first. */
  news: "/api/news" as Read<NewsLine[]>,
  revision: (id: Id, n: number) => `${task(id)}/design/${n}` as Read<DesignRevision>,
  log: (id: Id) => `${phase(id)}/log` as Read<LogLine[]>,
  /** `of` is one exact commit or set-aside ref, so an answer can never belong to another one. */
  changes: (id: Id, of: string) => `${phase(id)}/changes?of=${encodeURIComponent(of)}` as Read<Changes>,
  /** What Continue would bring in. `of` is `Phase.newerBase` and `save` the number of the newest one, or 0. */
  newerBase: (id: Id, of: string, save: number) => `${phase(id)}/newer-base?of=${encodeURIComponent(of)}&save=${save}` as Read<WouldBring>,
  leadLog: (id: Id) => `${project(id)}/lead/log` as Read<LogLine[]>,
  /** Newest first. */
  feedback: (id: Id) => `${project(id)}/feedback` as Read<Feedback[]>,
  /** What the owner and the Lead wrote to each other: the newest 100, oldest first. */
  leadTalk: (id: Id) => leadTalk(id) as Read<LeadMessage[]>,
  /** The newest list of tasks that the Lead proposed, or none. */
  proposals: (id: Id) => `${project(id)}/proposals` as Read<Proposal[]>,
  /** What pausing it, or going on, would be about now. */
  pausing: (id: Id) => `${project(id)}/pause` as Read<Pausing>,
  leadNotes: (id: Id) => `${project(id)}/lead/notes` as Read<Changes>,
};
