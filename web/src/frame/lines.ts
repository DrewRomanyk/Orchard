import { useSyncExternalStore } from "react";
import { read } from "../api/paths.ts";
import type { Draft, InboxItem, InboxLine, InitiativeSummary, ListWaits, Project, Thread } from "../api/types.ts";
import { placeOf } from "../ui/notices.ts";
import { href, NEEDS_YOU, parse, usePlace, withPanel, type Place } from "../ui/route.ts";
import { useRead } from "../ui/use.ts";
import type { Work } from "./Sidebar.tsx";

// What needs the owner, one line for each decision, in the order of the Host. Nothing here sorts anything.

export interface Waiting {
  /**
   * What the decision is about, never which one of them it is. A list or a result that takes the place of another keeps its key,
   * so the row that the owner looks at says that it changed. With another key it would be a new row, whose button works at once.
   */
  key: string;
  line: InboxLine;
  /** Where one decides about it: in the panel beside Home, or on a page of its own. */
  to: string;
  item?: InboxItem | undefined;
  list?: ListWaits | undefined;
  thread?: Thread | undefined;
  draft?: Draft | undefined;
  initiative?: InitiativeSummary | undefined;
  project?: Project | undefined;
}

/** What the panel beside Home can decide about. A design has too many words for it. */
const BESIDE: InboxItem["kind"][] = ["question", "result", "stopped", "unseen", "continue", "start"];

function openAt(item: InboxItem): string {
  if (!BESIDE.includes(item.kind) || item.phaseId === undefined || item.artifactId !== undefined) return placeOf(item);
  return withPanel(NEEDS_YOU, `phase.${[item.taskId, item.phaseId, ...(item.requestId === undefined ? [] : [item.requestId])].join(".")}`);
}

type Known = Pick<Work, "projects" | "tasks" | "threads"> & { inbox: NonNullable<Work["inbox"]>; initiatives: InitiativeSummary[] | undefined; drafts: Draft[] | undefined };

export function linesOf({ inbox, projects, tasks, initiatives, threads, drafts }: Known): Waiting[] {
  const named = (id: string | undefined) => projects?.find((one) => one.id === id);
  return inbox.lines.flatMap((line): Waiting | Waiting[] => {
    const { of, id, message } = line;
    const key = [of, id, message].filter((one) => one !== undefined).join(" ");
    if (of === "item") {
      const item = inbox.items.find((one) => one.id === id && one.section === "needs_you");
      return item ? { key: item.phaseId !== undefined && (item.kind === "question" || item.kind === "result") ? `${item.phaseId} ${item.kind}` : `${key} ${item.kind}`, line, item, to: openAt(item), project: named(tasks?.find((task) => task.id === item.taskId)?.projectId) } : [];
    }
    if (of === "initiative") {
      const initiative = initiatives?.find((one) => one.id === id);
      return { key, line, initiative, to: href(["initiatives", id]), project: named(initiative?.projectId) };
    }
    if (of === "list") return { key, line, list: { projectId: id, ...(message !== undefined && { message }) }, to: href(["projects", id, "proposal"], { message }), project: named(id) };
    if (of === "lead") return { key, line, to: withPanel(NEEDS_YOU, `lead.${id}`), project: named(id) };
    if (of === "thread") return { key, line, thread: threads?.find((one) => one.id === id), to: href(["threads", id]) };
    const draft = drafts?.find((one) => String(one.number) === id);
    return { key, line, draft, to: draft ? href(["projects", draft.projectId, "new"], { draft: id }) : NEEDS_YOU, project: named(draft?.projectId) };
  });
}

/** Absent until the Host's inbox is here. */
export function useLines(work: Work): Waiting[] | undefined {
  const { inbox, projects, tasks, threads } = work;
  const drafts = useRead(inbox?.drafts.length ? read.drafts : undefined).value;
  return inbox && linesOf({ inbox, projects, tasks, threads, drafts, initiatives: work.initiatives.value });
}

/**
 * The order on screen after something was decided: what is `taken` stays where it was, below whatever stood above it.
 * So nothing else comes under the finger.
 */
export function keepPlaces(last: string[], now: string[], taken: ReadonlySet<string>): string[] {
  const next = now.filter((key) => !taken.has(key));
  last.forEach((key, i) => {
    if (!taken.has(key)) return;
    const above = last.slice(0, i).findLast((one) => next.includes(one));
    next.splice(above === undefined ? 0 : next.indexOf(above) + 1, 0, key);
  });
  return next;
}

/** The way through what Home listed, for whoever opened something from there. */
export interface Walking {
  /** All that waited when it began, in the order of Home, and which one is open. */
  all: string[];
  at: string;
  /** Where that is. The walk shows itself nowhere else. */
  place: string;
}

let walk: Walking | undefined;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

const walking = () => walk;

/** Whatever is open beside a task, it is still the same place, and so is a panel beside another address of Home. */
const spot = ({ path, query }: Pick<Place, "path" | "query">) => (path[0] === "tasks" ? undefined : query.get("panel")) ?? path.join("/");

export function beginWalk(all: string[], at: string, to: string): void {
  walk = { all, at, place: spot(parse(to)) };
  for (const listener of listeners) listener();
}

/** What waits after this one, or else before it. */
export function nextOf(all: string[], at: string, waiting: string[]): string | undefined {
  const here = all.indexOf(at);
  return [...all.slice(here + 1), ...all.slice(0, Math.max(here, 0))].find((key) => waiting.includes(key));
}

/** Whether the owner is on their way through what Home listed. */
export function useWalk(): Walking | undefined {
  const now = useSyncExternalStore(subscribe, walking, walking);
  const place = usePlace();
  return now?.place === spot(place) ? now : undefined;
}
