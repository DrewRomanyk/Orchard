import { LONGEST_MESSAGE } from "../src/api/generated.ts";
import type { FolderRead, ReadAt, Refusal, Run, StartThread, Task, Thread, ThreadMessage, WriteInThread } from "../src/api/types.ts";
import * as fates from "./fates.ts";

type No = [error: Refusal["error"], message: string];

/** What the Host keeps of a thread. What the page gets is worked out of it at each read. */
export interface KeptThread {
  id: string;
  talk: ThreadMessage[];
  run: Run;
  status: Thread["status"];
  /** Up to which message an open page showed it. */
  seen: number;
  /** The folder that it reads, and what the newest run got of it. */
  reads?: FolderRead;
  /** The tasks that the owner made of it. */
  became?: Thread["became"];
  handedTo?: Thread["handedTo"];
  isEnding?: boolean;
  /** The last message when the owner put it away, and until when. Without that it is settled. */
  away?: { newest: number; until?: number | undefined } | undefined;
  /** Its time has come, and no page showed it since. */
  back?: string | undefined;
}

const open = ({ state }: ThreadMessage) => state !== undefined && state !== "answered";

const shown = ({ id, talk, run, status, seen, reads, became = [], handedTo = [], isEnding = false, away, back }: KeptThread): Thread => {
  const last = talk.at(-1)!;
  const isAway = away?.newest === last.n && (away.until === undefined || away.until > Date.now());
  const place = status === "working" || run.interrupted?.goesOn ? "working" : !isAway ? "yours" : away!.until === undefined ? "settled" : "snoozed";
  const waits = place === "yours" && !isEnding ? talk.find(open) : undefined;
  return {
    id, begins: talk[0]!.text.split("\n", 1)[0]!, newest: last.n, at: last.at, status, place, isEnding,
    unread: talk.some(({ n, from }) => from === "agent" && n > seen), run, became, handedTo, ...(waits && { waits: waits.at }), ...(place === "snoozed" && { until: new Date(away!.until!).toISOString() }), ...(place === "yours" && back !== undefined && { back }), ...(reads && { reads }),
  };
};

/** The owner's threads, with the rules and the words of `threads.rs`. */
export class Threads {
  readonly all: KeptThread[];
  readonly #owner: string;

  constructor(all: KeptThread[], owner: string) {
    this.all = all;
    this.#owner = owner;
  }

  list = (): Thread[] => this.all.map(shown).sort((a, b) => b.newest - a.newest);
  get = (id: string): KeptThread | undefined => this.all.find((one) => one.id === id);
  shown = (id: string): Thread => shown(this.get(id)!);
  waiting = (): string[] => this.list().filter(({ waits }) => waits !== undefined).map(({ id }) => id);

  /** One row of numbers for all of them. */
  #says(one: KeptThread, message: Omit<ThreadMessage, "n" | "at">): void {
    one.talk.push({ n: Math.max(0, ...this.all.flatMap(({ talk }) => talk.map(({ n }) => n))) + 1, at: new Date().toISOString(), ...message });
  }

  /** What the Host looks at before it asks the account's tool. */
  text(says: string | undefined): No | undefined {
    if (says?.trim() === "") return ["invalid", "The message is empty."];
    const long = [...says?.trim() ?? ""].length;
    return long > LONGEST_MESSAGE ? ["invalid", `The message has ${long} characters. At most ${LONGEST_MESSAGE} are possible.`] : undefined;
  }

  start({ text, accountId, asks }: Pick<StartThread, "text" | "accountId" | "asks">, reads?: FolderRead): KeptThread {
    const one: KeptThread = { id: `h${this.all.length + 1}`, talk: [], run: this.#run(0, accountId, asks), status: "working", seen: 0, ...(reads && { reads }) };
    this.all.push(one);
    this.#says(one, { from: "owner", by: this.#owner, text: text.trim(), state: "waits", fate: fates.waits(true) });
    return one;
  }

  /** Also starts an agent, unless one is at work. `at` is what that gets of the folder. */
  write(one: KeptThread, body: Omit<WriteInThread, "requestId"> & { requestId?: string }, at?: ReadAt): No | undefined {
    const { run, status, talk } = one;
    const working = status === "working";
    if (run.generation !== body.generation || working !== body.working || talk.at(-1)!.n !== body.newest || working && run.accountId !== body.accountId)
      return ["outdated", "This has changed since the page showed it."];
    if (body.text === undefined && (working || !talk.some(open))) return ["invalid", "Write a note, so the next worker knows why."];
    if (!working && one.isEnding)
      return ["blocked", "Orchard has not confirmed yet that the last run ended, so nothing was sent. If this takes longer than a minute, the end of its log says what may still run."];
    if (body.text !== undefined) this.#says(one, { from: "owner", by: this.#owner, text: body.text.trim(), ...(body.requestId && { receipt: body.requestId }), state: "waits", fate: fates.waits() });
    if (!working) Object.assign(one, { status: "working", away: undefined, run: this.#run(run.generation, body.accountId, body.asks), ...(one.reads && at && { reads: { ...one.reads, at } }) });
    return undefined;
  }

  see(one: KeptThread, newest: number, back?: string): void {
    if (newest >= one.talk.at(-1)!.n && back === one.back) one.back = undefined;
    one.seen = Math.max(one.seen, ...one.talk.map(({ n }) => n).filter((n) => n <= newest));
  }

  /** Settled, snoozed until a time, or back. */
  put(one: KeptThread, { newest, away, until, ...ran }: { newest: number; away: boolean; until?: number; generation?: number; working?: boolean }): No | undefined {
    if (until !== undefined && !away) return ["invalid", "A thread that comes back now needs no time for that."];
    if (until !== undefined && until <= Date.now()) return ["invalid", "This time is over already. Choose a later one."];
    const { generation = one.run.generation, working = one.status === "working" } = ran;
    if (one.talk.at(-1)!.n !== newest || generation !== one.run.generation || working !== (one.status === "working") || away && (working || one.run.interrupted?.goesOn)) return ["outdated", "The thread has changed."];
    one.back = undefined;
    one.away = away ? { newest, until } : undefined;
    return undefined;
  }

  /** Its time has come. */
  wakes(one: KeptThread): void {
    if (one.away?.until === undefined) return;
    one.back = new Date().toISOString();
    one.away = undefined;
  }

  /** The owner had it beside them when they wrote this task. */
  becomes(one: KeptThread, task: Thread["became"][number]): Task["cameFrom"] {
    one.became = [...one.became ?? [], task];
    return { threadId: one.id, begins: shown(one).begins };
  }

  /** With a message to the Lead of this project. */
  handOver(one: KeptThread, projectId: string, newest: number): No | undefined {
    if (!one.talk.some(({ n }) => n === newest)) return ["not_found", "Orchard has no such thing any more, or it does not belong here."];
    const before = one.handedTo?.find((to) => to.projectId === projectId);
    if (before && before.newest > newest) return undefined;
    one.handedTo = [...(one.handedTo ?? []).filter((to) => to !== before), { projectId, newest, at: new Date().toISOString() }];
    return undefined;
  }

  /** Only an agent that looked has read what waits, some time after its start. */
  reads(one: KeptThread): void {
    for (const message of one.talk) if (message.state === "waits") { message.state = "with_lead"; fates.gets(message); }
  }

  /** It answers what it has read. */
  replies(one: KeptThread, text: string): void {
    for (const message of one.talk) if (message.state === "with_lead") { message.state = "answered"; fates.reads(message); }
    this.#says(one, { from: "agent", by: one.run.accountId, text, ...(one.reads && { read: one.reads.at }) });
  }

  /** Whatever has no answer then waits for the next run. */
  ends(one: KeptThread, ending: Run["ending"] & string, detail = ""): void {
    for (const message of one.talk) if (message.state === "with_lead") { message.state = "waits"; fates.leaves(message); }
    Object.assign(one.run, { endedAt: new Date().toISOString(), ending, ...(detail && { detail }) });
    one.status = ending === "finished" ? "idle" : "stopped";
  }

  /** The run ends, and its agent goes on with what waits. */
  interrupts(one: KeptThread): void {
    this.ends(one, "stopped");
    fates.interrupts(one.run);
  }

  goesOn(one: KeptThread): void {
    Object.assign(one, { status: "working", run: { ...this.#run(one.run.generation, one.run.accountId, one.run.asks), agent: fates.SAME } });
  }

  #run = (last: number, accountId: string, asks: Run["asks"]): Run =>
    ({ generation: last + 1, accountId, startedAt: new Date().toISOString(), ownLogins: false, publication: 0, revision: 0, ...(asks && { asks }) });
}
