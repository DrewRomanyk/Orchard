import type { Account, Answer, HelpRequest, Phase, Project, Task } from "../api/types.ts";
import { useShown } from "../ui/shown.ts";
import { accountsChanged, BRANCHES_CHANGED, branchesOf, chosenAccount, pauseChanged, pauseFor, terms, type undecided, worker, workerChanged } from "./facts.ts";

// What an answer rests on, what follows it, and what is sent, wherever the owner taps it.

/** Everything of a question that an answer, or giving it to someone else, rests on. */
export const wording = (r: HelpRequest) => ({
  version: r.version, publication: r.publication, revision: r.revision, state: r.state, with: r.with,
  ask: r.ask, situation: r.situation, scope: r.requestedScope, note: r.leadNote, because: r.ownerBecause, suggestion: r.recommendation, otherwise: r.safeDefault,
  options: r.options, original: r.original, answer: r.answer?.at,
});
type Wording = ReturnType<typeof wording>;

/** The version goes up with every change, so say which one it was. */
export function questionChanged(was: Wording, now: Wording): string {
  const same = (...keys: (keyof Wording)[]) => keys.every((key) => JSON.stringify(was[key]) === JSON.stringify(now[key]));
  return !same("ask", "situation", "scope", "note", "because", "otherwise", "options", "original") ? "the words of the question"
    : !same("suggestion") ? "what is suggested"
    : !same("with", "state") ? "who the question is with"
    : "the question";
}

/**
 * What follows an answer, or a result that is sent back. It `continues` only the run that this is from, for whomever that
 * worked. `older` is for another one, `asks` leaves the next start to the owner, and until everything `loads`, nobody knows
 * who would pay.
 */
export function goesOn(from: number, { run, status }: Phase, account: Account | undefined, loaded: boolean): "continues" | "loads" | "older" | "asks" {
  if (!run || status === "working" || run.generation !== from) return "older";
  if (!loaded) return "loads";
  if (!account) return "asks";
  // A tool that names nobody at the moment is asked again before the start. One that never does says so.
  const same = account.signedIn === undefined ? run.signedIn !== undefined || account.runsAs !== undefined : run.signedIn === account.signedIn;
  return same ? "continues" : "asks";
}

/** What became of the phase that the tap let go on. */
export function wentOn(now: Task, { id, name }: Phase): string {
  const goes = now.phaseDetails.find((p) => p.id === id)?.goesOn;
  return goes?.stuck ? `${name} waits: ${goes.stuck}` : goes && !goes.holds ? goes.says : `${name} goes on.`;
}

export interface Answered {
  request: HelpRequest;
  phase: Phase;
  task: Task;
  project: Project | undefined;
  accounts: Account[] | undefined;
  /** The result that this answer makes outdated. */
  outdates?: ReturnType<typeof undecided>;
}

/** Whether somebody `receives` the answer at once or with their first start, and else who goes on after it. */
export function follows({ request, phase, project, accounts }: Answered) {
  const account = accounts?.find((a) => a.id === phase.run?.accountId);
  // Before the project is there, nobody knows whether a pause holds it or which branches it goes on from.
  return { account, next: goesOn(request.generation, phase, account, accounts !== undefined && project !== undefined), receives: worker(phase).working || !phase.run };
}
type Next = ReturnType<typeof follows>["next"];

function factsOf(of: Answered) {
  const { request, phase, task, project, accounts, outdates } = of;
  const { run } = phase;
  const { account } = follows(of);
  const loaded = accounts !== undefined && project !== undefined;
  return {
    question: { id: request.id, ...wording(request) }, receiver: worker(phase), outdates, plan: task.plan.version, newest: task.design.latest.number, without: phase.startsWithout?.says,
    run: run && { accountId: run.accountId, ...(run.asks && { asks: run.asks }) }, account: account && terms(account), pause: loaded ? { now: pauseFor(project, task) } : undefined, from: loaded ? branchesOf(project) : undefined,
  };
}
type Facts = ReturnType<typeof factsOf>;

/** What the tap rests on. Without anything to answer nothing can be tapped. */
export function useAnswering(of: Answered | undefined) {
  const { next, receives } = of ? follows(of) : { next: "older", receives: true };
  return useShown(of && factsOf(of), {
    question: questionChanged, receiver: workerChanged, outdates: "the result that waits for you", run: "the last worker",
    // One at work gets the answer, whatever it costs and waits for.
    plan: (_, now) => (receives ? undefined : now === undefined ? undefined : "what this task waits for"),
    newest: () => (next === "continues" ? "the newest revision of the design" : undefined),
    without: (_, now) => (receives || now === undefined ? undefined : "which merged code it may not get"),
    pause: (was, now) => (next !== "continues" || !was || !now ? undefined : pauseChanged(was.now, now.now)),
    from: (was, now) => (next === "continues" && was && now ? BRANCHES_CHANGED : undefined),
    account: (was, now) => (receives || !was || !now ? undefined : accountsChanged([was], [now])),
  });
}

/** What every answer sends from what was read, beside the answer itself. With `continues` the same tap lets the worker go on. */
export const answering = ({ question, receiver, run, plan, newest, without, account, pause, from }: Facts, next: Next): Omit<Answer, "requestId"> => ({
  version: question.version, publication: question.publication, ...receiver,
  ...(next === "continues" && run && account && from && { continues: { ...run, ...chosenAccount(account), plan, newest, ...(without !== undefined && { without }), ...pause?.now, ...from } }),
});
