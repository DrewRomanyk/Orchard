import type { AcceptBy, AcceptSetting, Project, Workflow, WorkflowChange, WorkflowPhase } from "../api/types.ts";
import { list, needWord } from "../ui/words.ts";

/** What the owner chooses for one phase. It goes by the name, so it also stands after an edit of the pack. */
export interface Choice {
  phase: string;
  lead: boolean;
  /** Only if the independent review says clear. */
  review: boolean;
  /** Also if nothing was tried. Only a project without checks asks this. */
  untried: boolean;
}
export type Draft = Choice[];

export const choiceFor = (draft: Draft, phase: string): Choice => draft.find((one) => one.phase === phase) ?? { phase, lead: false, review: false, untried: false };

export const withChoice = (draft: Draft, next: Choice): Draft => [...draft.filter((one) => one.phase !== next.phase), next];

export const draftOf = (phases: AcceptBy[]): Draft => phases.map(({ phase, who, needs }) => {
  const lead = who === "lead_when_sure";
  return { phase, lead, review: needs.includes("independent_review"), untried: lead && !needs.length };
});

/** What the workflow suggests. That nothing has to hold is never taken over, because the owner has to say that. */
export const suggestedOf = (flow: Workflow): Draft => flow.phases.map(({ name, accept }) =>
  ({ phase: name, lead: accept !== undefined, review: accept?.needs.includes("independent_review") ?? false, untried: false }));

/** For each phase, whether an independent review saw what was changed last by the time it ends. The Host refuses the condition anywhere else. */
export function reviewed(phases: Pick<WorkflowPhase, "readOnly" | "review" | "designs">[]): boolean[] {
  let was = false;
  return phases.map((phase) => (was = phase.readOnly && !phase.designs && (was || phase.review === true)));
}

/** What is sent. A project with checks always needs them, so nobody has to say so. */
export function acceptsOf(flow: Workflow, draft: Draft, hasChecks: boolean): AcceptBy[] {
  const can = reviewed(flow.phases);
  return flow.phases.map(({ name, designs }, i) => {
    if (designs) return { phase: name, who: "owner", needs: [] };
    const { lead, review, untried } = choiceFor(draft, name);
    // A condition that cannot hold is never left out, or the Lead could accept more than the owner chose.
    const cannot = review && !can[i] && (hasChecks || !untried);
    if (!lead || cannot) return { phase: name, who: "owner", needs: [] };
    if (untried && !hasChecks) return { phase: name, who: "lead_when_sure", needs: [] };
    return { phase: name, who: "lead_when_sure", needs: review ? ["checks_passed", "independent_review"] : ["checks_passed"] };
  });
}

export const isForLead = ({ who }: AcceptBy): boolean => who === "lead_when_sure";

/** Who accepts what, in one or two sentences. `write` puts the names of a stranger's steps into quotes. */
export function acceptWords(phases: AcceptBy[], write = (name: string) => name): string {
  const byNeeds = Map.groupBy(phases.filter(isForLead), ({ needs }) => (needs.length ? ` if ${list(needs.map((need) => needWord[need]))}` : ", also if nothing was tried"));
  if (!byNeeds.size) return "You accept every result.";
  const parts = [...byNeeds].map(([when, those]) => list(those.map(({ phase }) => write(phase))) + when);
  const own = phases.filter((one) => !isForLead(one)).map(({ phase }) => write(phase));
  return `The Lead accepts ${parts.join(", and ")}.${own.length ? ` You accept ${list(own)}.` : ""}`;
}

/** Whether what the owner set can be given again for this text, without another choice. */
export function fits(flow: Workflow, { phases }: AcceptSetting): boolean {
  const can = reviewed(flow.phases);
  return phases.length === flow.phases.length && phases.every((one, i) => one.phase === flow.phases[i]!.name && (can[i] || !one.needs.includes("independent_review")));
}

/** What this Lead may accept, also if that is only for tasks with an older text of the workflow. */
export const standing = (settings: AcceptSetting[], lead: Project["lead"]): AcceptSetting[] =>
  settings.filter((one) => one.endedAt === undefined && lead !== undefined && one.leadAccountId === lead.accountId && one.phases.some(isForLead));

/** How a choice for the Lead stands. One that has `changed` counts only for tasks from before, and none that `ended` comes back by itself. */
export function stateOf(setting: AcceptSetting | undefined, lead: Project["lead"]): "none" | "ended" | "changed" | "counts" {
  if (!setting?.phases.some(isForLead)) return "none";
  if (!standing([setting], lead).length) return "ended";
  return setting.since === "same" ? "counts" : "changed";
}

const PART: Record<string, string> = { purpose: "what it is for", proof: "when it is done", readOnly: "whether it changes files", review: "whether it is the independent review", accept: "whom it suggests to accept its result", designTemplate: "the text that its design starts from", briefTemplate: "the text that a brief starts from", designs: "whether an agent works out the design in it", skills: "which skills it gets", order: "the steps and their order", phase: "which phase it belongs to", ownAgent: "whether it gets a new agent", optional: "whether it is optional, and when it is worth having", phaseOptional: "whether its phase is optional, and when that is worth having" };

/** Where a text changed, such as "Implement, when it is done". */
export function placeWords({ place }: WorkflowChange): string {
  if (place[0] === "skills" && place[1] !== undefined) return `The skill ${place[1]}`;
  const words = place.filter((one, i) => !(i === 0 && one === "workflow") && !(i === 1 && one === "phases"));
  return words.map((one, i) => (i === words.length - 1 && Object.hasOwn(PART, one) ? PART[one]! : one)).join(", ") || "The workflow";
}
