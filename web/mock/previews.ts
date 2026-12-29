import type { HowToTry, Phase, Preview, PreviewState, Project, Refusal, StartPreview, Task } from "../src/api/types.ts";

type No = [error: Refusal["error"], message: string];

export const BY_OWNER = "You stopped it.";
export const DECIDED = "This result is decided, or there is a newer one.";

const goesOn = (one: Preview) => one.state !== "ended";
/** As the Host keeps it, in the order in which it writes it. */
export const storedHow = ({ command, opens, note = "" }: HowToTry): HowToTry => ({ command, opens: opens.trim(), ...(note.trim() && { note: note.trim() }) });
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** `Proposal::waits` of the store. */
const waits = (task: Task, phase: Phase | undefined, result: string, commit: string) =>
  phase !== undefined && task.stage !== "dropped" && ["result", "asks"].includes(phase.status) && phase.result?.id === result && phase.result.commit === commit
  && !phase.result.decision && phase.result.publication === task.design.publication?.number;

/** The result that the owner tries, with the rules and the words of `previews.rs`. There is one at most. */
export class Previews {
  one: Preview | undefined;
  /** What the Host says to every tap where it cannot try anything. */
  cannot: string | undefined;
  /** Whether the Host has not looked yet, so it says for a moment what is not true any more. */
  late = false;
  #tries = 0;

  list = (): Preview[] => (this.one ? [this.one] : []);

  start(phase: Phase, task: Task, project: Project, { requestId, resultId, commit, howToTry, newest }: StartPreview): No | undefined {
    const { one } = this;
    if (one?.id === requestId) {
      return same([one.phaseId, one.resultId, one.commit, one.howToTry], [phase.id, resultId, commit, howToTry]) ? undefined
        : ["invalid", "This was already sent with something else in it. Reload the page and try again."];
    }
    if (one && goesOn(one)) return ["blocked", `A result of "${one.title}" in ${one.project} is open already. Stop that one first.`];
    if (one?.id !== newest) return ["outdated", "Another result was tried since."];
    if (this.cannot !== undefined) return ["blocked", this.cannot];
    if (!waits(task, phase, resultId, commit)) return ["outdated", "This result does not wait for you any more."];
    if (!same(project.howToTry, storedHow(howToTry))) return ["outdated", "The project has another command for this now."];
    this.one = {
      id: requestId, projectId: project.id, project: project.name, taskId: task.id, title: task.title, phaseId: phase.id, resultId, commit, howToTry, state: "starting",
    };
    return undefined;
  }

  stop(id: string): No | undefined {
    if (this.one?.id !== id) return ["not_found", "Orchard has no such page to stop."];
    if (goesOn(this.one!)) this.is("stopping");
    return undefined;
  }

  /**
   * What only the Host finds out. The address is there while it is open, the reason once it ended, and what it printed from then on.
   * A test that says it before its tap on "Try it" arrived would else wait for a link that never comes.
   */
  is(state: PreviewState, more: Pick<Preview, "why" | "output"> = {}): void {
    if (!this.one || !goesOn(this.one) && state !== "ended") throw new Error(`Nothing runs that could be ${state}. Wait first until the page shows that it starts.`);
    const { address: _, why: __, ...one } = this.one;
    // Each start has a name that no page had before.
    const address = `http://try-${this.#tries += state === "open" ? 1 : 0}.localhost:21800${one.howToTry.opens}`;
    const { output = one.output, why = BY_OWNER } = more;
    this.one = { ...one, state, ...(state === "open" && { address }), ...(state === "ended" && { why }), ...(output !== undefined && { output }) };
  }

  /** The Host looks every two seconds. Returns whether it ends because nobody waits for the owner's word any more. */
  settle(task: (id: string) => Task | undefined): boolean {
    const { one } = this;
    if (this.late || !one || !goesOn(one) || one.state === "stopping") return false;
    const its = task(one.taskId);
    if (its && waits(its, its.phaseDetails.find((p) => p.id === one.phaseId), one.resultId, one.commit)) return false;
    this.is("stopping");
    return true;
  }
}
