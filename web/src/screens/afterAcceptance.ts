import type { Task } from "../api/types.ts";

/** A refusal to send with this tap does not withdraw a right the owner gave earlier. */
export function afterAcceptance(task: Pick<Task, "merging" | "opensItself"> & { pullRequest?: Pick<NonNullable<Task["pullRequest"]>, "stands" | "state"> }, upstream: boolean, sends: boolean, only: boolean): string {
  if (sends) return "GitHub receives the change.";
  if (task.merging) return task.merging;
  if (task.pullRequest?.stands === "open") return "The pull request stays open.";
  if (task.pullRequest?.state === "sending") return "The draft is on its way.";
  if (!upstream) return "Merge the change yourself after accepting.";
  if (!only && task.opensItself) return "Orchard can open a pull request when GitHub is available.";
  return "Accepting sends nothing.";
}
