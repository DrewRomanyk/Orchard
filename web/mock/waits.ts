// The Host's rules for what a task waits for, as in crates/core/src/{point,wait}.rs. A unit test holds them to
// contracts/waits/cases.json, like the ones of the Host.

import type { CannotWait, NewWait, Point, PointRead, Task, Word } from "../src/api/types.ts";
import { counts, outside } from "../src/ui/points.ts";

const POINTS: Point[] = ["design_approved", "accepted", "merged", "flag_some", "flag_everyone", "done"];
const at = (point: Point) => POINTS.indexOf(point);
const ofFlag = (point: Point) => point === "flag_some" || point === "flag_everyone";

/** What is known about a task that others wait for. */
export interface Known {
  approved: boolean;
  /** The accepted result of its last phase. */
  result?: string | undefined;
  flag?: string | undefined;
  dropped: boolean;
  words: Pick<Word, "number" | "by" | "name" | "point" | "reached" | "resultId" | "fresh" | "flag">[];
}

function alive(task: Known, point: Point): PointRead {
  if (task.flag === undefined && ofFlag(point)) return "no_flag";
  if (!task.approved || (at(point) >= at("accepted") && task.result === undefined)) return "not_yet";
  const all = outside(task.flag).filter((p) => at(p) <= at(point)).map((p) => counts(task.words, { resultId: task.result!, flag: task.flag }, p));
  return all.includes("not_yet") ? "not_yet" : all.includes("unknown") ? "unknown" : "reached";
}

export function reads(task: Known, point: Point): PointRead {
  const now = alive(task, point);
  return task.dropped && now !== "no_flag" && !stands(task, point) ? "dropped" : now;
}

/** Whether everything that was said still adds up to `point`, also if nobody can be read now, as after a restart. */
export function stands(task: Known, point: Point): boolean {
  const last = { ...task, words: task.words.map((w) => ({ ...w, fresh: true })) };
  return alive(last, point) === "reached" && (!task.dropped || alive(last, "merged") === "reached");
}

/** 0 is designing, then the phases from 1, and merging comes after all of them. */
export type Step = number;
export const MERGING: Step = Infinity;
export interface Waits { step: Step; on: string; until: Point }

/** The first step that is not finished, or none. */
export function stepOf(task: Known, accepted: number): Step | undefined {
  if (task.dropped || stands(task, "merged")) return undefined;
  return !task.approved ? 0 : task.result === undefined ? accepted + 1 : MERGING;
}

const covers = (one: Waits, other: Waits) => one.on === other.on && one.step <= other.step && at(one.until) >= at(other.until);
type Held = [wait: Waits, reads: PointRead];

/** In the words of the Host, for a yes that lets the checks accept. */
export const CHECKS_ACCEPT = "If every check passes on a step, Orchard accepts it by itself. Every review, the last step, and a step with a gap or another reason for doubt still wait for you.";

/** The same for one that lets the checks of the pull request count. */
export const REQUEST_CHECKS = "The checks on the pull request count too.";

/** What keeps `step` from starting now. */
export const holding = (waits: Waits[], step: Step, read: (on: string, point: Point) => PointRead): Held[] =>
  waits.filter((w) => w.step <= step).map((w): Held => [w, read(w.on, w.until)]).filter(([, now]) => now !== "reached");

const and = (all: string[]) => (all.length < 2 ? all.join("") : `${all.slice(0, -1).join(", ")} and ${all.at(-1)}`);
const REACHED: Record<Point, string> = { design_approved: "approved", accepted: "accepted", merged: "merged", flag_some: "on for some people", flag_everyone: "on for everyone", done: "done" };

function clause(holds: Held[], title: (id: string) => string, of: (now: PointRead, w: Waits) => Point | undefined): string {
  const named = holds.filter(([w, now]) => of(now, w) && !holds.some(([other]) => other.on === w.on && at(other.until) > at(w.until)));
  return and(POINTS.flatMap((point) => {
    const ids = [...new Set(named.filter(([w, now]) => of(now, w) === point).map(([w]) => w.on))];
    if (!ids.length) return [];
    const [names, s] = [and(ids.map((id) => `“${title(id)}”`)), ids.length > 1 ? "s" : ""];
    const who = ofFlag(point) ? `the flag${s} of ${names}` : names;
    return [`${who} ${s ? "are" : "is"} ${REACHED[point]}`];
  }));
}

/** What the first phase says if nobody can see these merges in `branch`. The mock has no commits, so it knows nothing about later phases. */
export const startsWithout = (phase: string, branch: string, unseen: string[]): string | undefined =>
  unseen.length ? `${phase} starts from ${branch}, and Orchard cannot see whether ${and(unseen.map((title) => `“${title}”`))} ${unseen.length > 1 ? "are" : "is"} in it.` : undefined;

/** How the pull request that Orchard sent stood at the last look. */
export type Sent = "open" | "merged";

/** What a waiting step says, or nothing if nothing holds it. `sent` is what a wait for a merge can go by until the base branch has it. */
export function sentence(step: string, holds: Held[], title: (id: string) => string, sent: (w: Waits) => Sent | undefined = () => undefined): string | undefined {
  if (!holds.length) return undefined;
  const unknown = (knows?: Sent) => clause(holds, title, (now, w) => (now === "unknown" && sent(w) === knows ? knows ? "merged" : w.until : undefined));
  const [merged, asked, unseen] = [unknown("merged"), unknown("open"), unknown()];
  const never = [...new Set(holds.flatMap(([w, now]) => (now === "dropped" ? [` “${title(w.on)}” was dropped, so that will not happen.`] : now === "no_flag" ? [` “${title(w.on)}” has no flag, so that will not happen.`] : [])))];
  return `${step} waits until ${clause(holds, title, (_, w) => w.until)}.${merged && ` GitHub says that ${merged}. Orchard looks for that in the base branch once a minute.`}${asked && ` Orchard asks GitHub once a minute whether ${asked}.`}${unseen && ` Orchard cannot see whether ${unseen}. Say so once it is true.`}${never.join("")}${never.length ? ` Choose what ${step} waits for instead.` : ""}`;
}

/** When a step starts by itself. `after` is the phase before it, if that is not accepted yet. `later` are the ones after it that the owner approved too. */
export function starts(step: string, account: string, after: string | undefined, holds: Held[], later: string[], title: (id: string) => string): string {
  const once = and([after === undefined ? "" : `${after} is accepted`, clause(holds, title, (_, w) => w.until)].filter(Boolean));
  const then = later.length ? ` Then ${and(later)} ${later.length === 1 ? "does too, as" : "do too, each as"} soon as it can.` : "";
  return `${step} starts by itself with ${account}${once && ` once ${once}`}.${then}`;
}

/** `designs`: how many of the first phases do that. The approval comes only after them. */
const leadsTo = (step: Step, point: Point, designs: number) => step <= designs || at(point) >= at(step === MERGING ? "merged" : "accepted");

/** The shortest circle that a wait of `task` closes, as each task with its wait. */
export function circle(all: Map<string, Waits[]>, task: string, designs: (id: string) => number): [string, Waits][] | undefined {
  const found = all.get(task)!.flatMap((start) => {
    const came = new Map<Waits, [string, Waits] | undefined>([[start, undefined]]);
    const next: [string, Waits][] = [[task, start]];
    for (const place of next) {
      for (const need of all.get(place[1].on) ?? []) {
        if (!leadsTo(need.step, place[1].until, designs(place[1].on))) continue;
        if (need === start) {
          const path = [place];
          for (let before = came.get(place[1]); before; before = came.get(before[1])) path.unshift(before);
          return [path];
        }
        if (came.has(need)) continue;
        came.set(need, place);
        next.push([place[1].on, need]);
      }
    }
    return [];
  });
  return found.sort((a, b) => a.length - b.length)[0];
}

const designsIn = (tasks: Task[]) => (id: string): number => tasks.find((one) => one.id === id)?.phaseDetails.filter(({ designs }) => designs).length ?? 0;

/** Why `task` cannot have this list, in the words of the Host. `all` are the lists of every task before that. */
export function impossible(task: Task, next: Waits[], flag: string | undefined, all: Map<string, Waits[]>, tasks: Task[]): string | undefined {
  const find = (id: string) => tasks.find((one) => one.id === id)!;
  const says = (own: Task, wait: Waits) => sentence(`${nameOf(own, wait.step)} of “${own.title}”`, [[wait, "not_yet"]], (id) => find(id).title)!;
  for (const wait of next) {
    if (wait.on === task.id) return "A task cannot wait for itself.";
    if (ofFlag(wait.until) && find(wait.on).plan.flag === undefined) return `“${find(wait.on).title}” ships behind no flag, so nothing can wait for one.`;
    if (next.some((other) => other !== wait && covers(other, wait))) return `Another wait in the list holds this back for as long already: ${says(task, wait)}`;
  }
  const closed = circle(new Map(all).set(task.id, next), task.id, designsIn(tasks));
  if (closed) return `None of these could ever start. ${closed.map(([id, wait]) => says(find(id), wait)).join(" ")}`;
  const need = flag === undefined ? [...all].filter(([, waits]) => waits.some((w) => w.on === task.id && ofFlag(w.until))) : [];
  return need.length ? `The flag has to stay, because these tasks wait for it: ${need.map(([id]) => `“${find(id).title}”`).join(", ")}.` : undefined;
}

/** Why `task` cannot wait for some of the `others` from `step` on, until they are merged or, if they only read, accepted. */
export const cannotWait = (task: Task, step: Step, others: Task[], all: Map<string, Waits[]>, tasks: Task[]): CannotWait[] => others.flatMap(({ id, onlyReads }) => {
  const wait: Waits = { on: id, step, until: onlyReads ? "accepted" : "merged" };
  const now = all.get(task.id) ?? [];
  if (now.some((one) => covers(one, wait) || covers(wait, one))) return [{ taskId: id, why: "This task waits for it already." }];
  // As the Host says it: short, because only the task to choose is on screen.
  const between = circle(new Map(all).set(task.id, [...now, wait]), task.id, designsIn(tasks))?.find(([, one]) => one.on === task.id)?.[0];
  if (between === id) return [{ taskId: id, why: "It waits for this task, so both would wait for ever." }];
  if (between !== undefined) return [{ taskId: id, why: `It waits for “${tasks.find((one) => one.id === between)!.title}”, which waits for this task. So all would wait for ever.` }];
  const why = impossible(task, [...now, wait], task.plan.flag, all, tasks);
  return why === undefined ? [] : [{ taskId: id, why }];
});

/** What the Host refuses before it looks at any other task. */
export function invalid(phases: string[], flag: string | undefined, waits: NewWait[]): string | undefined {
  if (flag !== undefined && !/^[A-Za-z0-9][A-Za-z0-9._/-]{0,127}$/.test(flag)) return "The name of a flag has letters, digits, dots, slashes, hyphens and underscores.";
  if (waits.length > 20) return "A task has at most 20 waits.";
  for (const { step, phase, why = "" } of waits) {
    if ((step === "phase") !== (phase !== undefined)) return "Name the phase that waits, and only for a phase.";
    if (phase !== undefined && !phases.includes(phase)) return `This task has no phase with the name ${phase}.`;
    if ([...why.trim()].length > 300) return "The reason is longer than 300 characters.";
  }
  return undefined;
}

export const nameOf = (task: Task, step: Step) => (step === 0 ? "Writing the brief" : step === MERGING ? "Merging" : task.phaseDetails[step - 1]!.name);

export function placed(phases: string[], { on, step, phase, until }: Omit<NewWait, "why">): Waits {
  return { on, until, step: step === "designing" ? 0 : step === "merging" ? MERGING : phases.indexOf(phase!) + 1 };
}
