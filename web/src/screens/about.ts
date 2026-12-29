import type { About, AboutKind, Task } from "../api/types.ts";
import { artifactPanel } from "../ui/tabs.ts";

// What a message to the Lead is about, if the owner opened its panel from there.

const KINDS: readonly string[] = ["task", "question", "result", "artifact"] satisfies AboutKind[];

/** The field of the Lead's panel. */
export const TO_LEAD = "to-lead";

/** A thing in a task. The task itself has no `id`. */
export type Thing = Omit<About, "says">;

/** The Lead's panel, for its address. Only one that was opened from something names that. */
export const leadPanel = (project: string, about?: Thing): string =>
  ["lead", project, ...(about ? [about.kind, about.taskId, ...(about.id === undefined ? [] : [about.id])] : [])].join(".");

/** Reads what stands after "lead." there. */
export function readLeadPanel(of: string): { project: string; about?: Thing } {
  const [project = "", kind, taskId, ...rest] = of.split(".");
  const id = rest.join(".");
  if (!kind || !KINDS.includes(kind) || !taskId || (kind === "task") !== (id === "")) return { project };
  return { project, about: { kind: kind as AboutKind, taskId, ...(id && { id }) } };
}

/** No Lead gets what a review of somebody else's copy says, so nothing in it is offered. */
export const canAskAbout = ({ review }: Pick<Task, "review">, kind: AboutKind): boolean => kind === "task" || review?.whose !== "others_copy";

/** What the owner reads above their words, and the Lead with them. The Host makes the same words in `show.rs` and compares. Absent if the task has no such thing. */
export function aboutSays(task: Task, { kind, id }: Thing): string | undefined {
  if (!canAskAbout(task, kind)) return undefined;
  switch (kind) {
    case "task": return `Task: ${task.title}`;
    case "question": {
      const one = task.requests.find((one) => one.id === id);
      return one && `Question: ${one.ask}`;
    }
    case "result": {
      const phase = task.phaseDetails.find(({ result }) => result?.id === id);
      return phase && `Result of ${phase.name}: ${task.title}`;
    }
    case "artifact": {
      const one = task.artifacts.find(({ artifact }) => artifact.id === id)?.artifact;
      return one && `${one.kind}: ${one.title}`;
    }
  }
}

/** Where the thing itself stands. */
export const aboutPlace = ({ kind, taskId, id }: Thing): [path: string[], params: Record<string, string>] =>
  [["tasks", taskId], id === undefined || kind === "result" ? {} : kind === "artifact" ? { panel: artifactPanel(taskId, id) } : { [kind]: id }];
