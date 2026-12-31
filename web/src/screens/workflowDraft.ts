import type { Pack, WorkflowCopy, Workflow, WorkflowPhase } from "../api/types.ts";
import { phasesOfFlow } from "../ui/phases.ts";

export interface DraftStep {
  key: string;
  source?: WorkflowPhase;
  step: WorkflowPhase;
}

export interface Lane {
  name: string;
  order: string[];
  steps: DraftStep[];
}

export interface Draft {
  lanes: Lane[];
  next: number;
}

export function copyOf(flow: Workflow): Draft {
  const lanes = phasesOfFlow(flow).map(({ word, steps }) => ({
    name: word,
    order: steps.map(({ step }) => step.name),
    steps: steps.map(({ step }) => ({ key: `source/${step.name}`, source: step, step })),
  }));
  return { lanes, next: 1 };
}

export type Edit =
  | { add: string }
  | { key: string; field: "purpose" | "proof"; text: string }
  | { key: string; move: -1 | 1 }
  | { key: string; remove: true };

export function edit(draft: Draft, action: Edit, removable: string[] = []): Draft {
  let { next } = draft;
  const lanes = draft.lanes.map((lane) => {
    const steps = lane.steps.slice();
    if ("add" in action) {
      if (lane.name !== action.add) return lane;
      let name: string;
      do {
        name = next === 1 ? "Read through" : `Read through ${next}`;
        next++;
      } while (draft.lanes.some((other) => other.steps.some(({ step }) => step.name === name)));
      const step = {
        name, partOf: lane.name, readOnly: true, skills: [], purpose: "", proof: "",
        ...(steps[0]!.step.designs && { designs: true }),
      };
      steps.push({ key: `added/${next - 1}`, step });
    } else {
      const at = steps.findIndex(({ key }) => key === action.key);
      const one = steps[at];
      if (!one) return lane;
      if ("field" in action) {
        steps[at] = { ...one, step: { ...one.step, [action.field]: action.text } };
      } else if ("move" in action) {
        const to = at + action.move;
        if (!steps[to]) return lane;
        steps[at] = steps[to];
        steps[to] = one;
      } else {
        if (one.source && !removable.includes(one.step.name)) return lane;
        steps.splice(at, 1);
      }
    }
    return { ...lane, steps };
  });
  return { lanes, next };
}

export function changesIn({ lanes }: Draft) {
  const changes: { name: string; was?: string; now: string }[] = [];
  for (const lane of lanes) {
    const order = lane.steps.map(({ step }) => step.name);
    if (order.length !== lane.order.length || order.some((name, i) => lane.order[i] !== name)) {
      changes.push({ name: lane.name, was: lane.order.join("\n"), now: order.join("\n") });
    }
    for (const { source, step } of lane.steps) {
      for (const field of ["purpose", "proof"] as const) {
        if (source?.[field] === step[field]) continue;
        const name = `${step.name} · ${field === "purpose" ? "Instruction" : "Done when"}`;
        changes.push({ name, ...(source && { was: source[field] }), now: step[field] });
      }
    }
  }
  return changes;
}

export const BUILD = "engineering/build-a-change";

export function comparedWith(draft: Draft, flow: Workflow): Draft {
  const latest = copyOf(flow);
  return { ...draft, lanes: draft.lanes.map((lane) => {
    const current = latest.lanes.find(({ name }) => name === lane.name);
    return { ...lane, order: current?.order ?? [], steps: lane.steps.map(({ key, step }) => {
      const source = current?.steps.find((one) => one.step.name === step.name)?.step;
      return { key, step, ...(source && { source }) };
    }) };
  }) };
}

export function copyFor(copies: WorkflowCopy[], project?: string) {
  return copies.find((c) => c.scope === project) ?? copies.find((c) => c.scope === "all");
}

export function withCopies(packs: Pack[], copies: WorkflowCopy[], project?: string): Pack[] {
  const copy = copyFor(copies, project);
  if (!copy || copy.blocked) return packs;
  return packs.map((pack) => ({ ...pack, workflows: pack.workflows.map((flow) => flow.id === BUILD ? copy.flow : flow) }));
}
