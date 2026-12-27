import type { Phase, Project, SentPullRequest, Task } from "../api/types.ts";
import { isFinished } from "./words.ts";

/** A place on the way of a task, as it stands in the address: `show=design`, `show=ok`, or `phase=` with its ID. */
export type At = "design" | "ok" | "pull-request" | "reviewers" | "merged" | { phase: string };

export interface WayStep {
  at: At;
  /** For a list and for `id`. */
  key: string;
  word: string;
  /** `left` is a phase that the owner went on without. */
  is: "past" | "now" | "later" | "left";
}

export const keyOf = (at: At): string => (typeof at === "string" ? at : `phase-${at.phase}`);

/** The phases that somebody still has to do, or that nobody did. */
const open = (task: Task) => task.phaseDetails.filter((phase) => !isFinished(phase));
const lastOf = (task: Task): Phase | undefined => task.phaseDetails.findLast((phase) => phase.status !== "left_out") ?? task.phaseDetails.at(-1);

/** The last result of a task waits for the owner under "Your OK". Any other one stands with its phase. */
export const isLast = (task: Task, phase: Phase): boolean => lastOf(task)?.id === phase.id;

/** Whether what is accepted goes to the repository. What only reads, and a review of somebody else's work, changes nothing there. */
export const isSent = (task: Pick<Task, "onlyReads" | "review">): boolean => !task.onlyReads && !task.review;

const isMerged = (task: Task): boolean => {
  const result = lastOf(task)?.result?.id;
  return result !== undefined && task.plan.merged.includes(result);
};

const isThere = (sent: SentPullRequest | undefined, result: string | undefined) => sent?.state === "opened" && sent.resultId === result;

/** What the task is at now, whoever has to do something there. */
export function nowAt(task: Task, project: Project | undefined): At {
  if (!task.design.publication) return "design";
  const next = open(task)[0];
  if (next) return next.status === "result" && isLast(task, next) ? "ok" : { phase: next.id };
  if (!isSent(task)) return "ok";
  if (isMerged(task) || task.stage === "done") return "merged";
  if (isThere(task.pullRequest, lastOf(task)?.result?.id)) return "reviewers";
  return task.pullRequest || project?.upstream ? "pull-request" : "merged";
}

/** Every step of the task's own workflow, and what follows it. */
export function wayOf(task: Task, project: Project | undefined): WayStep[] {
  const byPull = task.pullRequest !== undefined || project?.upstream !== undefined;
  const steps: { at: At; word: string }[] = [
    { at: "design", word: "Design" },
    ...task.phaseDetails.map((phase) => ({ at: { phase: phase.id }, word: phase.name })),
    { at: "ok", word: "Your OK" },
    ...(isSent(task) ? [
      ...(byPull ? [{ at: "pull-request", word: "Pull request" }, { at: "reviewers", word: "Checks and reviewers" }] as const : []),
      { at: "merged", word: "Merged" } as const,
    ] : []),
  ];
  const now = keyOf(nowAt(task, project));
  const place = steps.findIndex(({ at }) => keyOf(at) === now);
  // Nothing follows these, so they are behind the owner too.
  const over = open(task).length === 0 && (now === "ok" || (now === "merged" && (isMerged(task) || task.stage === "done")));
  return steps.map(({ at, word }, i) => {
    const phase = typeof at === "string" ? undefined : task.phaseDetails.find(({ id }) => id === at.phase);
    return { at, word, key: keyOf(at), is: phase?.status === "left_out" ? "left" : i < place || (i === place && over) ? "past" : i === place ? "now" : "later" };
  });
}

/** What comes after the step that the task is at. */
export const nextIn = (way: WayStep[]): WayStep[] => way.filter(({ is }) => is === "later");

const TABS = ["changes", "checks"] as const;
/** What opens from a step on a page of its own, and is about one phase. */
export type Tab = (typeof TABS)[number];
const STEPS = ["design", "ok", "pull-request", "reviewers", "merged"] as const;

interface Placed {
  at: At;
  tab?: Tab;
  /** What the agent did is open. */
  log?: true;
  phase: Phase | undefined;
}

/** Where an address leads. Every address that a task ever had still leads somewhere. */
export function placeIn(task: Task, project: Project | undefined, params: URLSearchParams): Placed {
  const named = task.phaseDetails.find((phase) => phase.id === params.get("phase"));
  const asked = task.requests.find((request) => request.id === params.get("question"));
  const asking = asked && task.phaseDetails.find((phase) => phase.id === asked.phaseId);
  const now = nowAt(task, project);
  const own = named ?? asking;
  const current = open(task)[0] ?? lastOf(task);
  // Both were names of what is on the page now.
  const show = params.get("show") ?? params.get("view") ?? params.get("beside");
  const about = own ?? (show === "ok" ? lastOf(task) : current);
  const step = STEPS.find((one) => one === show);
  if (step) return { at: step, phase: about };
  const tab = TABS.find((one) => one === show);
  const home = (phase: Phase): At => (["result", "done"].includes(phase.status) && isLast(task, phase) ? "ok" : { phase: phase.id });
  if (tab) return { at: about ? home(about) : now, tab, phase: about };
  if (show === "log" && about) return { at: { phase: about.id }, log: true, phase: about };
  if (params.has("send")) return { at: task.pullRequest?.state === "opened" ? "reviewers" : "pull-request", phase: current };
  if (params.has("text")) return { at: "ok", phase: lastOf(task) };
  if (own) return { at: asking ? { phase: own.id } : home(own), phase: own };
  // A newer revision waits. Whatever the worker needs from the owner comes first.
  const waits = task.design.edit !== undefined && task.stage !== "dropped" && !["asks", "result", "stopped"].includes(current?.status ?? "");
  return { at: waits ? "design" : now, phase: current };
}
