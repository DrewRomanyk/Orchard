import type { ChosenOptional, OffStep, Optional, Phase, Task } from "../api/types.ts";
import { textAt } from "./design.ts";

// What a workflow leaves to the owner. It is off until an approval switches it on, and the Host keeps that.

/** What the owner switched on the page so far. */
export type Switched = Record<string, boolean>;

interface Step { name: string; partOf?: string }

export const keyOf = ({ part, name }: Pick<Optional, "part" | "name">): string => `${part} ${name}`;

/** Where a step belongs to a phase that is optional too, that phase. */
export const insideOf = (one: Optional, all: Optional[], steps: Step[]): Optional | undefined =>
  (one.part === "step" ? all.find(({ part, name }) => part === "phase" && steps.some((step) => step.name === one.name && step.partOf === name)) : undefined);

/** What the switch stands at: the owner's own choice, or else what the last approval says, or else what the design recommends. */
export const standsAt = (one: Optional, switched: Switched, approved: boolean): boolean =>
  (one.fixed !== undefined ? one.on : switched[keyOf(one)] ?? (approved ? one.on : one.advice?.on ?? false));

/** What a tap says, one choice for each. A step is never on in a phase that is off. */
export function chosenOf(all: Optional[], switched: Switched, approved: boolean, steps: Step[]): ChosenOptional[] {
  return all.map((one) => {
    const inside = insideOf(one, all, steps);
    return { part: one.part, name: one.name, on: standsAt(one, switched, approved) && (!inside || standsAt(inside, switched, approved)) };
  });
}

/** Whether the design that is approved can be approved again with other parts. */
export const canChooseAgain = (task: Pick<Task, "design" | "designing" | "stage" | "optional">): boolean =>
  task.stage !== "dropped" && task.design.publication !== undefined && task.design.publication.revision === textAt(task, "design").newest?.number && (task.optional ?? []).some(({ fixed }) => fixed === undefined);

/** Whether these choices leave a step on. */
export const isOn = (chosen: ChosenOptional[], { name, partOf }: Step): boolean =>
  chosen.every((one) => one.on || (one.part === "phase" ? one.name !== partOf : one.name !== name));

/** Every step of the workflow in order, also those that are off. */
export function everyStep({ phaseDetails, offSteps = [] }: Pick<Task, "phaseDetails" | "offSteps">): (Phase | OffStep)[] {
  const off = (at: number) => offSteps.filter(({ after }) => after === at);
  return [...off(0), ...phaseDetails.flatMap((phase, i) => [phase, ...off(i + 1)])];
}
