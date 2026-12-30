import type { ArtifactSummary, ChangeState, Id, InboxItem, Task, TaskChange, TaskStage } from "../api/types.ts";

// A task can have several changes, each with steps and a pull request of its own. Whatever is about one of them gets the
// task as if that were its only one, so a task with one change needs nothing of this. See decision 024.

/** A task, or as much of it as one of its `changes` is about. */
export interface OneChange extends Task {
  change?: TaskChange;
  whole?: Task;
}

/** What only counts for all of the task, such as its design, a flag or dropping it. */
export const wholeOf = (task: OneChange): Task => task.whole ?? task;

const STAGE: Record<ChangeState, TaskStage> = { waits: "open", working: "open", yours: "open", accepted: "on_its_way", merged: "done", out: "open" };

/** The task as if this were its only change. All of it, if it has no such change. */
export function ofChange(task: Task, id: Id | undefined): OneChange {
  const change = task.changes?.find((one) => one.id === id);
  if (!change) return task;
  const { changes, changesMerged: _, offSteps, ...rest } = task;
  const { id: _id, title: _title, state, says: _says, phaseIds, standsOn: _on, ...facts } = change;
  const others = changes!.filter((one) => one !== change);
  const notMine = new Set(others.flatMap((one) => one.phaseIds));
  const mine = <One extends { id: Id }>(all: One[]) => all.filter((one) => !notMine.has(one.id));
  const theirs = new Set(others.map(({ pullRequest }) => pullRequest?.artifactId));
  return {
    ...rest, ...facts, change, whole: task,
    // Its own requests, artifacts and steps, beside what is about none.
    phases: mine(task.phases), phaseDetails: mine(task.phaseDetails).filter((phase) => phase.designs || phaseIds.includes(phase.id)),
    requests: task.requests.filter(({ phaseId }) => !notMine.has(phaseId)),
    artifacts: task.artifacts.filter(({ artifact }) => !theirs.has(artifact.id)),
    ...(offSteps && { offSteps: offSteps.filter((step) => step.changeId === undefined || step.changeId === id).map((step) => ({ ...step, after: mine(task.phaseDetails.slice(0, step.after)).length })) }),
    stage: task.stage === "dropped" ? "dropped" : STAGE[state],
  };
}

/** The same, by one of its steps. */
export const ofStep = (task: Task, phaseId: Id | undefined): OneChange => ofChange(task, task.changes?.find(({ phaseIds }) => phaseId !== undefined && phaseIds.includes(phaseId))?.id);

/** What a step is called where those of several changes stand together. */
export function stepIn(task: Pick<Task, "changes">, { id, name }: { id: Id; name: string }): string {
  const of = task.changes?.find(({ phaseIds }) => phaseIds.includes(id));
  return of ? `${name} of “${of.title}”` : name;
}

/** The same, by the pull request that Orchard opened for it. */
export const ofPull = (task: Task, artifactId: Id): OneChange => ofChange(task, task.changes?.find(({ pullRequest }) => pullRequest?.artifactId === artifactId)?.id);

/** The pull requests that Orchard opened for this task. */
export const openedFor = (task: Task): Set<ArtifactSummary["id"]> =>
  new Set([task, ...task.changes ?? []].flatMap(({ pullRequest }) => (pullRequest?.state === "opened" && pullRequest.artifactId !== undefined ? [pullRequest.artifactId] : [])));

/** The changes that something in the inbox needs the owner for. */
export const changesNeeding = (about: InboxItem[]): Set<Id> => new Set(about.flatMap(({ section, changeId }) => (section === "needs_you" && changeId !== undefined ? [changeId] : [])));

/**
 * The change that the page is about while its address names none: the first one that needs the owner, or else the one that
 * the agent works on, or else the first one that is not merged. `was` stays for as long as it needs them.
 */
export function changeNow(task: Pick<Task, "changes">, needs: ReadonlySet<Id>, was?: Id): Id | undefined {
  const all = task.changes ?? [];
  const open = all.filter(({ state }) => state !== "merged" && state !== "out");
  const next = open.find(({ id }) => id === was && needs.has(id)) ?? open.find(({ id }) => needs.has(id)) ?? open.find(({ state }) => state === "yours") ?? open.find(({ state }) => state === "working") ?? open[0];
  return (next ?? all.findLast(({ state, out }) => state === "merged" && !out) ?? all[0])?.id;
}

/** The change that an address names, by itself, by one of its steps or by a question of one. */
export function changeIn(task: Task, params: URLSearchParams): Id | undefined {
  const named = params.get("change");
  const phase = params.get("phase") ?? task.requests.find(({ id }) => id === params.get("question"))?.phaseId;
  return (task.changes?.find(({ id }) => id === named) ?? ofStep(task, phase).change)?.id;
}

export const mergedSay = ({ merged, of }: NonNullable<Task["changesMerged"]>): string => `${merged} of ${of} merged`;
