import type * as T from "../src/api/types.ts";
import { chosenOf, isOn, missingReviewer } from "../src/ui/optional.ts";
import type { Mock } from "./server.ts";

// What a workflow leaves to the owner. The workflows of the story have nothing optional, so a test or a picture asks for it.

export const step = (name: string, partOf: string, readOnly: boolean, more: Partial<T.WorkflowPhase> = {}): T.WorkflowPhase =>
  ({ name, partOf, readOnly, purpose: `${name}, as the approved design says.`, proof: "The report names what it rests on.", skills: [], ...more });

const STEPS = [step("Build", "Build", false), step("Review", "Build", true, { review: true }), step("Switch it on", "Rollout", false, { optional: true }), step("Log check", "Rollout", true, { optional: true })];

export const PARTS: T.Optional[] = [
  {
    part: "phase", name: "Rollout", on: false, worth: "When members get the change behind a feature flag.", may: "An agent may change files, on a branch of its own.",
    advice: { on: true, why: "The time zone changes for every member at once, and a flag lets you go back." },
  },
  {
    part: "step", name: "Log check", on: false, worth: "When a mistake would only show in the logs.", may: "An agent only reads here and changes no files.",
    advice: { on: false, why: "A wrong time shows on the page itself." },
  },
];

/** Each task keeps all of its steps here, as the Host does, and shows only those that are on. */
export class Parts {
  readonly #all = new Map<string, T.Phase[]>();
  /** Of a workflow, by its ID. */
  readonly of = new Map<string, T.Optional[]>();

  give(task: T.Task, optional: T.Optional[]): void {
    this.#all.set(task.id, task.phaseDetails);
    task.optional = structuredClone(optional);
    this.#show(task);
  }

  /** Whether this is a choice for each, and none for something else. */
  fits(optional: T.Optional[] = [], chosen: T.ChosenOptional[] = []): boolean {
    const named = (all: Pick<T.Optional, "part" | "name">[]) => all.map(({ part, name }) => `${part} ${name}`).sort().join("\n");
    return !missingReviewer(optional, chosen) && named(optional) === named(chosen) && optional.every((one) => one.fixed === undefined || chosen.some((next) => next.part === one.part && next.name === one.name && next.on === one.on));
  }

  choose(task: T.Task, chosen: T.ChosenOptional[]): void {
    for (const one of task.optional ?? []) one.on = chosen.some(({ part, name, on }) => on && part === one.part && name === one.name);
    if (task.optional) this.#show(task);
  }

  #show(task: T.Task): void {
    const chosen = chosenOf(task.optional!, {}, true, this.#all.get(task.id)!);
    task.phaseDetails = [];
    const offSteps: T.OffStep[] = [];
    for (const phase of this.#all.get(task.id)!) {
      if (isOn(chosen, phase)) task.phaseDetails.push(phase);
      else offSteps.push({ id: phase.id, name: phase.name, after: task.phaseDetails.length, generation: phase.run?.generation ?? 0, readOnly: phase.readOnly, ...(phase.partOf !== undefined && { partOf: phase.partOf }) });
    }
    if (offSteps.length) task.offSteps = offSteps;
    else delete task.offSteps;
  }
}

/** The first workflow of the story gets an optional phase with an optional step in it, and so does a task whose design waits. */
export function optional(mock: Mock, steps = STEPS, parts = PARTS): T.Task {
  const flow = mock.world.packs[0]!.workflows[0]!;
  flow.phases = structuredClone(steps);
  flow.optional = parts.map(({ advice: _, ...one }) => one);
  mock.parts.of.set(flow.id, parts);
  const task = mock.task("t-guide");
  const [first] = task.phaseDetails;
  task.phaseDetails = steps.map(({ skills: _, optional: __, accept: ___, ...one }, i) => ({ ...structuredClone(first!), id: `t-guide-${i}`, ...one, blockedBy: i ? `${steps[i - 1]!.name} has to be accepted first.` : "The brief is not approved yet." }));
  mock.parts.give(task, parts);
  mock.changed([task.id]);
  return task;
}
