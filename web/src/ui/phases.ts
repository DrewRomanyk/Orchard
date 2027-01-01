import type { Agent, PlannedAgent, ArtifactSummary, Designing, InboxItem, Optional, Phase, Project, Task, TaskArtifact, Workflow } from "../api/types.ts";
import type { LastRun } from "../talk/models.ts";
import { openedFor, wholeOf } from "./changes.ts";
import { counts, outside } from "./points.ts";
import { nameOf as nameOfText } from "./design.ts";
import { tabOf } from "./tabs.ts";
import { isLast, isText, wayOf, type WayStep } from "./way.ts";
import { count, currentTry, isRunning, UNNAMED } from "./words.ts";

/** The same choice for a planned start, its receipt and any retry it covers. */
export function agentFor(base: Agent & { agents?: PlannedAgent[] }, phase: string | undefined, choices: (PlannedAgent | { phaseId: string; takes: Agent })[] | undefined = base.agents): Agent {
  const selected = choices?.find((one) => one.phaseId === phase);
  return selected ? "takes" in selected ? selected.takes : selected : base;
}

/** One step in a phase of the timeline. What a workflow calls a phase, one run of an agent with its result, is a step here. */
export interface PhaseStep {
  key: string;
  word: string;
  is: WayStep["is"];
  /** What of it stands at its end, such as the revision that was approved. */
  says?: string;
  phase?: Phase;
  /** For the step that a flag of Orchard is at: whether its time runs. */
  opens?: boolean;
}

export interface TaskPhase {
  key: string;
  /** What part of the page its heading leads to. */
  part: "design" | "build" | "rollout";
  word: string;
  steps: PhaseStep[];
  /** Whose conversation this phase has. A reviewer has none to offer: what counts is what it found. */
  talk?: Phase;
}

export const isFlag = ({ icon }: Pick<ArtifactSummary, "icon">): boolean => icon === "flag";
const isPull = ({ icon }: Pick<ArtifactSummary, "icon">): boolean => icon === "pull_request";
/** Those that Orchard did not open itself. One that it opened stands with what it sent. */
export const pullsOf = (task: Task): TaskArtifact[] => { const own = openedFor(task); return task.artifacts.filter(({ artifact }) => isPull(artifact) && !own.has(artifact.id)); };
export const hasOwnPart = (artifact: Pick<ArtifactSummary, "icon">): boolean => isFlag(artifact) || isPull(artifact);
export const flagsOf = (task: Task): TaskArtifact[] => task.artifacts.filter(({ artifact }) => isFlag(artifact));
export const hasRollout = (task: Task): boolean => task.plan.flag !== undefined || flagsOf(task).length > 0 || task.rollouts.length > 0 || (task.rolloutPlans?.plans.length ?? 0) > 0;

/** Whether an agent only reviewed what others of this task made. The review of somebody else's change is the work of its task. */
export const isReviewer = (task: Task, phase: Phase): boolean => phase.review === true && !task.review;

const lastBegun = (steps: Phase[]): Phase | undefined => steps
  .filter(({ run }) => run !== undefined)
  .reduce<Phase | undefined>((last, step) => (last && last.run!.startedAt > step.run!.startedAt ? last : step), undefined);

/** Of steps that one agent does, the last one that began. In a flat list each has its own, and the last one that is no review counts. */
const talkOf = (task: Task, steps: Phase[]): Phase | undefined =>
  lastBegun(steps.some(({ sharesAgent }) => sharesAgent) ? steps.filter(({ sharesAgent }) => sharesAgent) : steps.filter((step) => !isReviewer(task, step)));

/** The last run of the agent that goes on with this step, unless the owner takes another one. Only the Host knows whose that is. */
export function lastOfAgent(task: Task, { sameAgent }: Phase): LastRun | undefined {
  const step = sameAgent && task.phaseDetails.find(({ id }) => id === sameAgent.phaseId);
  const run = step && [...(step.run ? [step.run] : []), ...step.history].find(({ generation }) => generation === sameAgent.generation);
  return run && { ...run, model: sameAgent!.model };
}

/** Steps that follow each other with one name are one phase. A flat list is one phase without a name. */
export function byPhase<Step extends { partOf?: string }>(steps: Step[]): Step[][] {
  const groups: Step[][] = [];
  for (const step of steps) {
    const last = groups.at(-1);
    if (last && last[0]!.partOf === step.partOf) last.push(step);
    else groups.push([step]);
  }
  return groups;
}

const nameOf = (task: Task, group: Phase[]): string => group[0]!.partOf ?? (task.review ? "Review" : UNNAMED);

/** The steps of its phase that this step shares an agent with, and so a thread. Alone, if it has an agent of its own. */
export function sharing(task: Task, phase: Phase): Phase[] {
  const group = byPhase(task.phaseDetails).find((steps) => steps.includes(phase))!;
  return phase.sharesAgent ? group.filter(({ sharesAgent }) => sharesAgent) : [phase];
}

/** Which tab a panel is, with the task at hand: steps that share an agent have one thread, so they are one tab. */
export function tabWith(at: string, taskOf: (id: string) => Task | undefined): string {
  const [kind, taskId = "", phaseId] = at.split(".");
  const task = kind === "talk" ? taskOf(taskId) : undefined;
  const phase = task?.phaseDetails.find(({ id }) => id === phaseId);
  return task && phase ? tabOf(["talk", taskId, sharing(task, phase)[0]!.id].join(".")) : tabOf(at);
}

/** What the thread of this step is called: as its phase, unless that has others. */
export function threadName(task: Task, phase: Phase): string {
  const group = byPhase(task.phaseDetails).find((steps) => steps.includes(phase))!;
  const others = group.filter((step) => step !== phase && !isReviewer(task, step));
  return phase.sharesAgent || !others.length && !isReviewer(task, phase) ? nameOf(task, group) : phase.name;
}

type FlowStep = Workflow["phases"][number];

/**
 * The phases that a task of this workflow will have, each with its steps, and whether a new agent begins there. What is `off`
 * until the owner switches it on says so itself, a phase for all of its steps.
 */
export const phasesOfFlow = ({ phases, optional = [] }: Workflow): { word: string; off?: Optional | undefined; steps: { step: FlowStep; begins: boolean; off?: Optional | undefined }[] }[] =>
  byPhase(phases).map((steps) => {
    const first = steps.find(({ sharesAgent }) => sharesAgent);
    const off = (part: Optional["part"], name: string | undefined) => optional.find((one) => one.part === part && one.name === name);
    return {
      word: steps[0]!.partOf ?? UNNAMED, off: off("phase", steps[0]!.partOf),
      steps: steps.map((step) => ({ step, begins: !step.sharesAgent || step === first, off: off("step", step.name) })),
    };
  });

/** The same in one line, to compare workflows by. */
export const phasesInShort = (flow: Workflow): string => {
  const named = (name: string, off: Optional | undefined) => (off ? `optional ${name}` : name);
  return phasesOfFlow(flow).map(({ word, off, steps }) => `${named(word, off)} (${steps.map((one) => named(one.step.name, one.off)).join(", ")})`).join(", then ");
};

/** A step as a line of a list or a task has it. `off` says why it does not come by itself. */
export type StepAhead = Pick<Phase, "name" | "readOnly" | "partOf"> & { review?: boolean; designs?: boolean; off?: "optional" | "left out" | undefined };

/** Every step that a task goes through, in one line, so that nobody says yes to a name alone. */
export const wayInShort = (workflow: string, steps: StepAhead[]): string => `${workflow}: ${byPhase(steps).map((group) => {
  const word = group[0]!.partOf ?? UNNAMED;
  const names = group.map(({ name, off }) => (off ? `${off} ${name}` : name)).join(", ");
  return names === word ? word : `${word} (${names})`;
}).join(", then ")}`;

/**
 * The phases that this task has, each with its steps. The workflow says which of them belong together, and a flat list is one
 * phase without a name. Where an agent designs, the brief begins that phase. A flag follows the work in Rollout, or gets a phase of its own at the end.
 */
export function phasesOf(task: Task, project: Project | undefined): TaskPhase[] {
  const groups = byPhase(task.phaseDetails.filter(({ designs }) => !designs));
  const steps = buildSteps(task, project);
  const phases: TaskPhase[] = [
    // Nobody writes a brief to review a change of somebody else.
    ...(task.review ? [] : task.designing ? [designPhase(task, task.designing)] : [{ key: "design", part: "design", word: "Brief", steps: designSteps(task) } as const]),
    ...groups.map((group, i): TaskPhase => {
      const talk = talkOf(task, group);
      return {
        key: `work-${i}`, part: "build", word: nameOf(task, group), ...(talk && { talk }),
        // What follows the workflow, such as the owner's OK, is about all of its work, so it ends the last phase.
        steps: steps.filter(({ phase }) => (phase ? group.includes(phase) : i === groups.length - 1)),
      };
    }),
  ];
  if (hasRollout(task)) {
    const rollout = phases.find(({ word }) => word.toLowerCase() === "rollout");
    const flags = rolloutSteps(task);
    if (rollout) {
      rollout.part = "rollout";
      rollout.steps.push(...flags);
    } else phases.push({ key: "rollout", part: "rollout", word: "Rollout", steps: flags });
  }
  return phases;
}

function designSteps({ design: { latest, publication, edit } }: Task): PhaseStep[] {
  return [
    { key: "written", word: "Written", is: "past", says: `r${latest.number}` },
    ...(publication ? [{ key: "approved", word: "Approved", is: "past", says: `r${publication.revision}` } as const] : []),
    ...(!publication || edit ? [{ key: "design", word: publication ? "Your next yes" : "Your yes", is: "now" } as const] : []),
  ];
}

/** What a phase with a design is called if its workflow does not say. */
const DESIGN = "Design";

function designPhase(task: Task, { brief, accepted, versions }: Designing): TaskPhase {
  const all = task.phaseDetails.filter(({ designs }) => designs);
  const way = wayOf(task, undefined);
  const isOf = ({ id }: Phase) => way.find(({ key }) => key === `phase-${id}`)!.is;
  const drafts = all.find(({ review }) => !review);
  const written = versions.findLast(({ forBrief }) => forBrief);
  const asked = drafts && accepted ? task.requests.filter((one) => one.phaseId === drafts.id && one.publication === accepted.number).length : 0;
  const { publication, edit } = task.design;
  // A brief that the owner wrote later and never accepted is not the one that is built.
  const counts = publication && accepted ? accepted.revision : brief.number;
  const talk = talkOf(task, all);
  // One agent asks and writes, in one step of the workflow. What it is at stands with whichever of the two that is.
  const drafting = drafts && ([
    { key: written ? "align" : `phase-${drafts.id}`, word: "Align", is: written && isOf(drafts) !== "left" ? "past" : isOf(drafts), ...(asked > 0 && { says: count(asked, "question") }), ...(!written && { phase: drafts }) },
    { key: written ? `phase-${drafts.id}` : "written", word: "Design", is: !written ? "later" : isOf(drafts) === "left" ? "past" : isOf(drafts), ...(written && { says: nameOfText(task, written.revision), phase: drafts }) },
  ] satisfies PhaseStep[]);
  return {
    key: "design", part: "design", word: all.find(({ partOf }) => partOf !== undefined)?.partOf ?? DESIGN, ...(talk && { talk }),
    steps: [
      { key: "brief", word: "Brief", is: publication || accepted?.revision === brief.number ? "past" : "now", says: `r${counts}` },
      ...(drafting ?? []),
      ...all.filter((phase) => phase !== drafts).map((phase): PhaseStep => {
        // It can be about an older version than the newest one.
        const read = phase.review ? versions.findLast((one) => one.forBrief && one.review && one.reviews.some(({ phaseId }) => phaseId === phase.id)) : undefined;
        return { key: `phase-${phase.id}`, word: phase.name, is: isOf(phase), ...(read && !isRunning(phase) && { says: nameOfText(task, read.revision) }), phase };
      }),
      ...(publication ? [{ key: "approved", word: "Approved", is: "past", says: nameOfText(task, publication.revision) } as const] : []),
      ...(!publication || edit ? [{ key: "design", word: publication ? "Your next yes" : "Your yes", is: edit ? "now" : way.find(({ key }) => key === "design")!.is } as const] : []),
    ],
  };
}

function buildSteps(task: Task, project: Project | undefined): PhaseStep[] {
  const designs = (id: string) => task.phaseDetails.some((phase) => phase.id === id && phase.designs);
  const way = wayOf(task, project).filter(({ at }) => (typeof at === "string" ? !isText(at) : !designs(at.phase)));
  return way.flatMap(({ at, key, word, is }): PhaseStep[] => {
    if (typeof at !== "string") {
      const phase = task.phaseDetails.find(({ id }) => id === at.phase)!;
      const now = isRunning(phase) ? currentTry(phase) : undefined;
      return [{ key, word, is, phase, ...(now && { says: `Try ${now.n} of ${now.of}` }) }];
    }
    if (at !== "pull-request") return at === "reviewers" ? [] : [{ key, word, is }];
    // What happens to it at GitHub stands on its own bar, so here it is one step until it is merged.
    const waits = way.some((one) => one.at === "reviewers" && one.is === "now");
    const { pullRequest: sent } = task;
    return [{ key, word, is: waits ? "now" : is, ...(sent?.number !== undefined && { says: `#${sent.number}` }) }];
  });
}

const POINT = { merged: "Merged", flag_some: "On for some people", flag_everyone: "On for everyone" };

/** The steps that the owner agreed to, or those that a design still asks for. */
function scheduled({ rollouts, rolloutPlans }: Task): PhaseStep[] {
  // One that the owner moves has no steps of Orchard any more, and then the flag itself says how far it is.
  const moved = rollouts.filter(({ state }) => state !== "left" && state !== "over" && state !== "replaced");
  // Its schedule can get another yes, but that says nothing about how far the flag is.
  if (moved.length === 0 && rollouts.some(({ state }) => state === "left")) return [];
  const all = moved.length > 0 ? moved : (rolloutPlans?.plans ?? []).map((plan) => ({ ...plan, id: plan.flag, state: undefined }));
  const stands = { over: "past", now: "now", next: "later" } as const;
  return all.flatMap((one) => {
    const { id, flag, steps, state } = one;
    const end = "end" in one && one.end && !one.end.kept ? one.end : undefined;
    const named = (word: string) => (all.length > 1 ? `${flag}: ${word}` : word);
    return [
      ...steps.map(({ share, is }, i): PhaseStep => ({ key: `${id}-${i}`, word: named(share), is: is ? stands[is] : "later", ...(is === "now" && { opens: state === "opens" }) })),
      ...(end ? [
        { key: `${id}-code`, word: named("Out of the code"), is: stands[end.outOfCode] },
        { key: `${id}-gone`, word: named("Delete the flag"), is: stands[end.deleted] },
      ] : []),
    ];
  });
}

export function rolloutSteps(of: Task): PhaseStep[] {
  const task = wholeOf(of);
  const steps = scheduled(task);
  if (steps.length > 0) return steps;
  const flags = flagsOf(task);
  const several = flags.length > 1;
  const own = flags.flatMap(({ artifact: { id, title, state, steps } }): PhaseStep[] => {
    // What was read of it before says nothing about now, so such a flag is not done with it.
    if (state === "gone") return [{ key: id, word: title, is: "left", says: "Gone" }];
    if (state === "new") return [{ key: id, word: title, is: "now", says: "Not read yet" }];
    const next = state === "known" ? steps.findIndex(({ reached }) => !reached) : -1;
    return [
      ...steps.map((step, i): PhaseStep => ({
        key: `${id}-${i}`, word: several ? `${title}: ${step.title}` : step.title, is: step.reached ? "past" : i === next && next > 0 ? "now" : "later",
      })),
      ...(state === "unknown" ? [{ key: id, word: title, is: "now", says: "Cannot be read now" } as const] : []),
    ];
  });
  if (own.length > 0) return own;
  const about = { resultId: task.phaseDetails.findLast((phase) => isLast(task, phase))?.result?.id ?? "", flag: task.plan.flag };
  // Nobody linked the flag, so all that is known is what somebody said about it.
  return outside(task.plan.flag).filter((point) => point !== "merged")
    .map((point) => ({ key: point, word: POINT[point], is: counts(task.plan.words, about, point) === "reached" ? "past" : "later" }));
}

/** The step that something in the inbox is about. */
export function asksAt(task: Task, { kind, phaseId, artifactId }: Pick<InboxItem, "kind" | "phaseId" | "artifactId">): string | undefined {
  if (kind === "accept_brief") return "brief";
  if (kind === "approve_design") return "design";
  if (kind === "rollout") return "rollout";
  if (artifactId !== undefined) {
    // It can be here before what it is about is.
    if (artifactId === task.pullRequest?.artifactId) return "pull-request";
    const about = task.artifacts.find(({ artifact }) => artifact.id === artifactId)?.artifact;
    return about && (isPull(about) ? "pull-request" : isFlag(about) ? "rollout" : undefined);
  }
  if (kind === "pull_request" || kind === "wish" || kind === "to_open" || kind === "to_merge" || kind === "to_settle") return "pull-request";
  const phase = task.phaseDetails.find(({ id }) => id === phaseId);
  if ((kind === "result" || kind === "branch") && phase && isLast(task, phase)) return "ok";
  return phase && `phase-${phase.id}`;
}
