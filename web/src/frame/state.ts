import type { Inbox, InboxItem, InitiativeSummary, Project, TaskSummary, Thread } from "../api/types.ts";
import { endingMayWait, list, phaseWord, stateWord, withoutOf } from "../ui/words.ts";

/** What the owner sees of a task at a glance. Those in `NEEDS` need them. */
export type State = Exclude<InboxItem["kind"], "lead_answered"> | "on_its_way" | "dropped";

/** What holds up work comes first, so a task that needs several things shows the most urgent one. */
const NEEDS: State[] = ["question", "result", "stopped", "unseen", "rollout", "branch", "pull_request", "action", "wish", "to_open", "to_settle", "news", "accept_brief", "approve_design", "continue", "start"];

/** The most urgent first. */
export const byUrgency = (a: State, b: State) => NEEDS.indexOf(a) - NEEDS.indexOf(b);

/** The states that need nothing from the owner, in the order they are listed. The sidebar has no dropped tasks. */
export const QUIET = ["working", "on_its_way", "waiting", "done"] as const satisfies State[];
export type Quiet = (typeof QUIET)[number] | "dropped";

export const isQuiet = (state: State): state is Quiet => state === "dropped" || (QUIET as readonly State[]).includes(state);

/** What the Host says about each task, for every page that shows one. Only its inbox says that something needs the owner, or that Orchard itself is at it, such as with the checks of a result. */
export function statesOf(tasks: TaskSummary[], inbox: InboxItem[]): Map<string, State> {
  const needs = new Map<string, number>();
  const atWork = new Set(inbox.filter(({ section, kind }) => section === "working" && kind === "waiting").map(({ taskId }) => taskId));
  for (const { section, kind, taskId } of inbox) {
    if (section !== "needs_you") continue;
    const rank = NEEDS.indexOf(kind as State);
    if (rank >= 0) needs.set(taskId, Math.min(rank, needs.get(taskId) ?? rank));
  }
  return new Map(tasks.map(({ id, phases, stage }) => {
    const rank = needs.get(id);
    return [id, stage === "dropped" ? "dropped"
      : rank !== undefined ? NEEDS[rank]!
      : atWork.has(id) || phases.some((phase) => phase.status === "working") ? "working"
      : stage === "on_its_way" || stage === "done" ? stage : "waiting"];
  }));
}

/** Those that the owner has not completed. A completed one is on its own page and under "All work". */
export const live = (all: InitiativeSummary[]) => all.filter((one) => one.confirmedAt === undefined);

/**
 * Under what the sidebar lists a task: its initiative, or else its project. Nowhere, if it was dropped or nothing in its
 * completed initiative needs the owner. Whatever needs them is always listed, also before the initiatives are known. The
 * others wait for them, or they would only jump from one place to another.
 */
export function homeOf(task: TaskSummary, state: State, initiatives: InitiativeSummary[] | undefined): string | undefined {
  if (!initiatives) return isQuiet(state) ? undefined : task.projectId;
  const one = initiatives.find(({ id, projectId }) => id === task.initiativeId && projectId === task.projectId);
  if (state === "dropped" || one?.confirmedAt !== undefined && isQuiet(state)) return undefined;
  return one && one.confirmedAt === undefined ? one.id : task.projectId;
}

/** Whether the Lead of a project needs the owner, which only the inbox says, or is at work. */
export type LeadIs = "needs" | "working" | undefined;
export const leadIs = ({ inbox, projects }: { inbox?: Pick<Inbox, "leads" | "proposals"> | undefined; projects?: Pick<Project, "id" | "lead">[] | undefined }, project: string): LeadIs =>
  (inbox?.leads.includes(project) || inbox?.proposals.some(({ projectId }) => projectId === project) ? "needs"
    : projects?.find(({ id }) => id === project)?.lead?.status === "working" ? "working" : undefined);

/** Where a thread stands in the sidebar. What needs the owner always stays in sight above the folded groups. */
export type ThreadGroup = Thread["place"] | "waiting";

export function threadGroup(
  thread: Pick<Thread, "id" | "place" | "status" | "waits" | "isEnding" | "unread" | "back"> & { run?: Pick<Thread["run"], "closing" | "ending"> },
  needs?: readonly string[],
): ThreadGroup {
  if (thread.waits !== undefined || needs?.includes(thread.id)) return "yours";
  if (thread.place === "working" || thread.status === "working") return "working";
  if (thread.place === "snoozed" || thread.place === "settled") return thread.place;
  if ((thread.place as string) === "waiting"
    || ((thread.isEnding || thread.run?.closing === true) && endingMayWait(thread.run?.ending) && !thread.unread && thread.back === undefined)) return "waiting";
  return "yours";
}

/** The phases that the state of a task is about. */
const phasesAt = ({ phases }: TaskSummary, state: State, about: InboxItem[]) => (state === "working" ? phases.filter((phase) => phase.status === "working")
  : isQuiet(state) ? [] : phases.filter((phase) => about.some((item) => item.section === "needs_you" && item.kind === state && item.phaseId === phase.id)));

/** Those among them that Orchard cannot see at work. */
export function unseenIn(task: TaskSummary, state: State, about: InboxItem[]) {
  const of = phasesAt(task, state, about);
  return { of, unseen: of.filter((phase) => phase.unseen !== undefined) };
}

/** What comes before Orchard sends work back by itself, in the Host's words. `waits` is about something outside. */
export const beforeTry = ({ phases }: Pick<TaskSummary, "phases">, about: InboxItem[]): string | undefined =>
  about.find((item) => item.kind === "waiting" && ["working", "waiting"].includes(item.section) && phases.some(({ id, status }) => id === item.phaseId && status !== "waits"))?.detail;

/** What a task is at, in words, and which phase that is about. `about` is what the inbox says of this task. */
export function inWords(task: TaskSummary, state: State, about: InboxItem[]): string {
  if (state === "waiting" && about.some((item) => item.section === "paused")) return "Waiting, because its project is paused";
  // One that needs the owner makes another state, so these are with the Lead.
  if (state === "waiting" && about.some((item) => item.kind === "question")) return "The Lead is looking at a question";
  if (state === "waiting" && about.some((item) => item.kind === "result")) return "The Lead is looking at a result";
  const inside = phasesAt(task, state, about);
  const goesBack = state === "waiting" || state === "working" && !inside[0] ? beforeTry(task, about) : undefined;
  if (goesBack !== undefined) return goesBack;
  const without = withoutOf(task.phases);
  if (without && (state === "on_its_way" || state === "done")) return (state === "done" ? stateWord.done : "Accepted") + without;
  if (without && state === "to_open") return `Accepted${without}: ${stateWord.to_open.toLowerCase()}`;
  const word = state === "branch" || !inside[0] ? stateWord[state] : inside.every((phase) => phase.noRoom !== undefined) ? "Waiting for room on the disk" : phaseWord[inside[0].status];
  return inside.length ? `${list(inside.map((phase) => phase.name))}: ${word.toLowerCase()}` : word;
}

/** The phases that the inbox says need the owner. */
export const needing = (about: InboxItem[]): Set<string | undefined> => new Set(about.filter((item) => item.section === "needs_you").map((item) => item.phaseId));

export const phaseWordColor = ({ id }: { id: string }, needs: Set<string | undefined>): string => (needs.has(id) ? "text-needs" : "text-muted-foreground");

/** The color of a phase's bar in the head of its task. Whoever uses it also writes the word. */
export const phaseColor = ({ id, status }: TaskSummary["phases"][number], needs: Set<string | undefined>): string =>
  (needs.has(id) ? "bg-needs" : status === "done" ? "bg-done" : status === "working" ? "bg-working" : "bg-border");

const LATER = "border-input opacity-60";
/** Its dot in a row of phases, which is a ring until something happens there. The shape says the same as the color: half is at work, a corner up needs the owner. */
export const phaseDot = ({ id, status }: TaskSummary["phases"][number], needs: Set<string | undefined>): string =>
  (needs.has(id) ? "rotate-45 rounded-none border-needs bg-needs-fill" : status === "done" ? "border-done bg-done" : status === "working" ? "border-working bg-linear-to-r from-working from-50% to-transparent to-50%" : LATER);
export const mergedColor = (merged: boolean): string => (merged ? "border-done bg-done" : LATER);

/** Where a task stands in a list of work, in the order of the list. What a Lead looks at, and what was accepted and is not finished yet, is being worked on too. */
export const GROUPS = { needs: "Needs you", working: "Working", waiting: "Waiting", done: "Done" };
export type Group = keyof typeof GROUPS;

export function groupOf(state: State, about: InboxItem[]): Group {
  if (!isQuiet(state)) return "needs";
  if (state === "dropped") return "done";
  // The Host says so if nobody is at accepted work, here or outside.
  if (state === "on_its_way") return about.some(({ section }) => section === "waiting" || section === "paused") ? "waiting" : "working";
  return state === "waiting" && about.some((item) => item.section === "waiting" && (item.kind === "question" || item.kind === "result")) ? "working" : state;
}

export const groupColor: Record<Group, string> = { needs: "text-needs", working: "text-working", waiting: "", done: "text-done" };
/** The edge of a card. */
export const groupEdge = (group: Group): string => (group === "needs" ? "border-needs" : "border-border");

/** A phase in the timeline of a task, by the word at its end. One without such a word did not begin, or waits. */
export const phaseEdge: Record<string, string> = { "Needs you": "border-needs bg-needs-soft", Done: "border-done/45", Working: "border-working/60" };
export const phaseInk: Record<string, string> = { "Needs you": "text-needs", Done: "text-done", Working: "text-working" };

/** The step that a task is at. While the inbox has not said what that is, it has no color. */
export const stepColor = (state: State | undefined): string =>
  (!state || state === "waiting" || state === "dropped" ? "bg-muted text-foreground" : state === "working" ? "bg-working-soft text-working" : isQuiet(state) ? "bg-done-soft text-done" : "bg-needs-soft text-needs");
