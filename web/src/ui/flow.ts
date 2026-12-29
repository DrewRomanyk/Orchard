import type { Workflow } from "../api/types.ts";
import { phasesOfFlow } from "./phases.ts";

// One workflow on its own page, and what of it is open beside it. Both stand in the address, so they are promises.

/** What of a workflow one can open: the yes to the brief that comes first, a phase or a step. */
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

/**
 * Whose agent goes on with this step: that of `from`. If all before it that share their agent can be left out, a new one begins
 * unless one of `maybe` is switched on. With neither, a new one always begins.
 */
export function agentOf({ steps }: FlowPhase, one: FlowStep): { from?: FlowStep; maybe?: FlowStep[] } {
  const before = one.step.sharesAgent ? steps.slice(0, steps.indexOf(one)).filter(({ step }) => step.sharesAgent) : [];
  const from = before.findLast(({ off }) => !off);
  return from ? { from } : before.length ? { maybe: before } : {};
}

/** The first sentence of a description, for a row. A dot within a word or a number ends none. */
export const firstSentence = (text: string): string => /^.*?[.!?](?=\s+\p{Lu}|\s*$)/su.exec(text.trim())?.[0] ?? text.trim();

/** Orchard's own, which it begins from the link of a pull request. Nobody writes a brief for it, and its results always come to the owner. */
export const isOfPullRequest = ({ id }: Workflow): boolean => id === "orchard/review-a-pull-request";

/** Whether an agent works out the design in it, between the owner's yes to the brief and the one to the design. */
export const designsIn = ({ phases }: Workflow): boolean => phases.some(({ designs }) => designs);

/**
 * What sends the work of a step back by itself. A failed check does it only for the last step that changes files, so for an
 * earlier one it depends on whether the owner switches a later one on. A phase is switched on with all of its steps that are
 * not optional themselves. Nothing sends back a review that began from the link of a pull request, or an agent that designs.
 */
export function goesAgainFor(flow: Workflow, name: string): "check" | "check_unless_later" | "end" | "never" {
  if (isOfPullRequest(flow)) return "never";
  const all = stepsOfFlow(flow);
  const at = all.findIndex(({ one }) => one.step.name === name);
  if (all[at]?.one.step.designs) return "never";
  if (at < 0 || all[at]!.one.step.readOnly) return "end";
  const later = all.slice(at + 1).filter(({ one }) => !one.step.readOnly);
  const comesToo = ({ phase, one }: (typeof all)[number]) => !one.off && (!phase.off || phase === all[at]!.phase);
  return later.some(comesToo) ? "end" : later.length ? "check_unless_later" : "check";
}
