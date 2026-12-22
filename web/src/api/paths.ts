import type { Read } from "./host.ts";
import type {
  Account, Changes, DesignRevision, Feedback, HelpRequest, Id, Inbox, LogLine, Pack, Project, Task, TaskSummary,
} from "./types.ts";

/** One segment of an address. IDs can come from a link, so they may not climb out of theirs. */
function segment(id: Id): string {
  return encodeURIComponent(/^\.*$/.test(id) ? "_" : id);
}

export const task = (id: Id) => `/api/tasks/${segment(id)}`;
export const phase = (id: Id) => `/api/phases/${segment(id)}`;
export const request = (id: Id) => `/api/requests/${segment(id)}`;
export const project = (id: Id) => `/api/projects/${segment(id)}`;
export const account = (id: Id) => `/api/accounts/${segment(id)}`;

export const read = {
  inbox: "/api/inbox" as Read<Inbox>,
  projects: "/api/projects" as Read<Project[]>,
  accounts: "/api/accounts" as Read<Account[]>,
  packs: "/api/packs" as Read<Pack[]>,
  tasks: (id: Id) => `${project(id)}/tasks` as Read<TaskSummary[]>,
  task: (id: Id) => task(id) as Read<Task>,
  revision: (id: Id, n: number) => `${task(id)}/design/${n}` as Read<DesignRevision>,
  log: (id: Id) => `${phase(id)}/log` as Read<LogLine[]>,
  /** `of` is one exact commit or set-aside ref, so an answer can never belong to another one. */
  changes: (id: Id, of: string) => `${phase(id)}/changes?of=${encodeURIComponent(of)}` as Read<Changes>,
  wordings: (id: Id) => `${request(id)}/wordings` as Read<HelpRequest[]>,
  leadLog: (id: Id) => `${project(id)}/lead/log` as Read<LogLine[]>,
  /** Newest first. */
  feedback: (id: Id) => `${project(id)}/feedback` as Read<Feedback[]>,
  leadNotes: (id: Id) => `${project(id)}/lead/notes` as Read<Changes>,
};
