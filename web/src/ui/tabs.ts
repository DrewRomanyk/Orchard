import type { Task } from "../api/types.ts";
import type { TextAt } from "./design.ts";

// Which panels are open at the right of a page, as tabs. An address names the one that is seen, and the settings of this
// browser keep the others. Nothing here starts or decides anything.

/** The task, the project or the other page that these tabs belong to. Home is also at the addresses it had before. */
export function scopeOf(path: string[]): string {
  const [first = "home", id] = path;
  if (first === "inbox" || first === "needs-you") return "home";
  return (first === "tasks" || first === "projects") && id !== undefined ? `${first}/${id}` : path.join("/") || first;
}

/** What is open there once `at` is seen: it takes the place of its own tab, or stands at the end. */
export function withTab(open: string[], at: string, keyOf: (at: string) => string = tabOf): string[] {
  const all = open.includes(at) ? open : [...open, at];
  const first = new Map<string, string>();
  for (const one of all) {
    const key = keyOf(one);
    // The first of a kind keeps its place, and the one that is seen says what stands there.
    if (!first.has(key) || one === at) first.set(key, one);
  }
  return [...first.values()];
}

/** Which tab is seen after this one is closed: the one behind it, or else the one before. */
export function neighbour(open: string[], closed: string): string | undefined {
  const at = open.indexOf(closed);
  return open[at + 1] ?? open[at - 1];
}

/**
 * Two addresses with the same answer are one tab. What the Lead is asked about and which commit one looks at can change in it.
 * One walks through the decisions of a list, so all of these are one, and so are the parts of a workflow.
 */
export function tabOf(at: string): string {
  const [kind = "", ...of] = at.split(".");
  if (kind === "changes" && at.includes("~")) return at;
  if (kind === "phase" || kind === "flow") return kind;
  if (kind === "lead" || kind === "brief" || kind === "design") return [kind, of[0]].join(".");
  return kind === "changes" || kind === "checks" || kind === "talk" ? [kind, of[0], of[1]].join(".") : at;
}

/** For the address of the panel with a pull request, a flag or whatever else is linked to a task. */
export const artifactPanel = (taskId: string, id: string): string => `artifact.${taskId}.${id}`;

/** The panel with a brief or a design to read, or with an older revision of it. A brief without a design keeps the address that it had. */
export const designPanel = ({ id }: Pick<Task, "id">, at: TextAt, revision?: number): string => [at, id, ...(revision === undefined ? [] : [revision])].join(".");

/** Reads "t12.a34" of such an address. The ID can have dots of its own. */
export function readOf(of: string): [taskId: string, id: string] {
  const dot = of.indexOf(".");
  return dot < 0 ? [of, ""] : [of.slice(0, dot), of.slice(dot + 1)];
}

/** "#219" of a pull request, if its link says it. */
export const numberOf = (link: string | undefined): string | undefined => {
  const number = /\/pull\/(\d+)$/.exec(link ?? "")?.[1];
  return number === undefined ? undefined : `#${number}`;
};
