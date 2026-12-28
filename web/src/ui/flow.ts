import type { Workflow } from "../api/types.ts";
import { phasesOfFlow } from "./phases.ts";

// One workflow on its own page, and what of it is open beside it. Both stand in the address, so they are promises.

/** What of a workflow one can open: the yes to the design that comes first, a phase or a step. */
export type FlowPart = { is: "design" } | { is: "phase" | "step"; name: string };

export const flowPath = (id: string): string[] => ["packs", id];

const coded = (parts: string[]) => parts.map(encodeURIComponent).join(":");

function decoded(of: string): string[] | undefined {
  try {
    return of.split(":").map(decodeURIComponent);
  } catch {
    return undefined;
  }
}

export const flowPanel = (id: string, part: FlowPart): string => `flow.${coded(part.is === "design" ? [id, part.is] : [id, part.is, part.name])}`;

/** Reads what follows `flow.` in the address. */
export function readFlowPanel(of: string): { id: string; part: FlowPart } | undefined {
  const [id, is, name, ...more] = decoded(of) ?? [];
  if (!id || more.length > 0) return undefined;
  if (is === "design") return name === undefined ? { id, part: { is } } : undefined;
  return (is === "phase" || is === "step") && name ? { id, part: { is, name } } : undefined;
}

export const acceptsPanel = (project: string, workflow: string): string => `accepts.${coded([project, workflow])}`;

/** Reads what follows `accepts.` in the address. */
export function readAcceptsPanel(of: string): { project: string; workflow: string } | undefined {
  const [project, workflow, ...more] = decoded(of) ?? [];
  return project && workflow && more.length === 0 ? { project, workflow } : undefined;
}

export type FlowPhase = ReturnType<typeof phasesOfFlow>[number];
export type FlowStep = FlowPhase["steps"][number];

/** The steps in order, each with its phase. */
export const stepsOfFlow = (flow: Workflow): { phase: FlowPhase; one: FlowStep }[] => phasesOfFlow(flow).flatMap((phase) => phase.steps.map((one) => ({ phase, one })));

/** The step whose agent goes on with this one. Absent if a new agent begins it. */
export function goesOnFrom({ steps }: FlowPhase, one: FlowStep): FlowStep | undefined {
  return one.begins ? undefined : steps.slice(0, steps.indexOf(one)).findLast(({ step }) => step.sharesAgent);
}

/** The first sentence of a description, for a row. A dot within a word or a number ends none. */
export const firstSentence = (text: string): string => /^.*?[.!?](?=\s+\p{Lu}|\s*$)/su.exec(text.trim())?.[0] ?? text.trim();

/** Orchard's own, which it begins from the link of a pull request. Nobody works out a design for it, and its results always come to the owner. */
export const isOfPullRequest = ({ id }: Workflow): boolean => id === "orchard/review-a-pull-request";

/**
 * What sends the work of a step back by itself. A failed check does it only for the last step that changes files, so for an
 * earlier one it depends on whether the owner switches a later one on.
 */
export function goesAgainFor({ phases }: Workflow, name: string): "check" | "check_unless_later" | "end" {
  const at = phases.findIndex((step) => step.name === name);
  if (at < 0 || phases[at]!.readOnly) return "end";
  const later = phases.slice(at + 1).filter(({ readOnly }) => !readOnly);
  return later.some(({ optional }) => !optional) ? "end" : later.length ? "check_unless_later" : "check";
}
