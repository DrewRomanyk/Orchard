import { NOT_ANSWERED, NOT_READ } from "../api/generated.ts";
import type { AgentEdit, AgentStep, LeadMark, LogLine, Ran, Run } from "../api/types.ts";

// Turns the lines of a log and the messages of a talk into the rows of a conversation. It knows no tool: the Host's
// runner did that. Only lines that a plugin once wrote have no step, so what they are is read from their kind here.

/** The part of a message that a row needs. */
export interface Spoken { n: number; id?: string; from: string; by: string; at: string; text: string; state?: string; ran?: Ran }

/** One thing in a run: words, a step, or a line of Orchard's own. With `held` it wanted to end too early, and goes on. */
export type Did = { key: string; run: number; at: string; until: string } & (
  | { kind: "said" | "note" | "problem" | "held"; text: string }
  | { kind: "step"; text: string; step: AgentStep; /** The lines whose long texts have an address of their own. */ whole: number[] });
export type StepDid = Extract<Did, { kind: "step" }>;

export type Row<M extends Spoken> =
  | { kind: "owner"; key: string; message: M }
  /** An agent begins to speak or to work. `by` is the ID of its account, if anything says that, and `ran` what its answer says of its run. */
  | { kind: "who"; key: string; run: number | undefined; by: string | undefined; at: string; ran?: Ran }
  | { kind: "answer"; key: string; message: M }
  | { kind: "said" | "problem" | "held"; key: string; text: string; at: string }
  /** `lasted` is in milliseconds, with the words in between. */
  | { kind: "work"; key: string; run: number; all: Did[]; live: boolean; lasted: number }
  /** Something that the owner did to the Lead in between. */
  | { kind: "mark"; key: string; mark: LeadMark }
  | { kind: "ended"; key: string };

const CALL = /^orchard (\w+)(?:: ([\s\S]*))?$/;

/** What a line without a step says all the same. Older logs and those of plugins have only such lines. */
function stepIn({ kind, text }: LogLine): Omit<AgentStep, "id"> | undefined {
  if (kind === "ran") return { does: "command", state: "done" };
  if (kind === "edited") return { does: "edit", state: "done", edits: text.split(", ").map((path): AgentEdit => ({ path })) };
  const [, tool, given] = kind === "orchard" ? CALL.exec(text) ?? [] : [];
  return tool === undefined ? undefined : { does: "call", state: "done", ...(given !== undefined && { given }) };
}

/** What the log holds, one entry for each step however many lines it has, and what the closed room printed apart. */
export function read(lines: LogLine[]): { all: Did[]; room: LogLine[] } {
  const all: Did[] = [];
  const room: LogLine[] = [];
  const steps = new Map<string, StepDid>();
  const words = new Map<string, Extract<Did, { text: string }>>();
  // The last line of each kind, if it was a step that only its words tell. The rest of a long one belongs to it.
  const told = new Map<string, StepDid>();
  for (const line of lines) {
    if (line.kind === "room") { room.push(line); continue; }
    const longer = line.goesOn && !line.step ? told.get(`${line.run} ${line.kind}`) : undefined;
    if (longer) {
      longer.step = { ...longer.step, given: (longer.step.given ?? "") + line.text };
      longer.until = line.at;
      continue;
    }
    const id = line.step?.id ? `${line.run} ${line.step.id}` : undefined;
    // The first line of a step may come only with what is older, so that line cannot name it.
    const base = { key: id ?? `${line.n}`, run: line.run, at: line.at, until: line.at };
    const known = id === undefined ? undefined : steps.get(id);
    if (line.step && known) {
      known.step = { ...known.step, ...line.step };
      known.until = line.at;
      if (line.text) known.text = line.text;
      if (line.step.more) known.whole.push(line.n);
      continue;
    }
    const step = line.step ?? stepIn(line);
    if (step) {
      const text = line.step ? line.text : line.text.replace(/^(orchard \w+): [\s\S]*$/, "$1");
      const did: StepDid = { ...base, kind: "step", text, step: { id: `${line.n}`, ...step }, whole: step.more ? [line.n] : [] };
      if (id !== undefined) steps.set(id, did);
      else told.set(`${line.run} ${line.kind}`, did);
      all.push(did);
      continue;
    }
    told.delete(`${line.run} ${line.kind}`);
    const kind = line.kind === "said" ? "said" : line.kind === "problem" ? "problem" : "note";
    const before = words.get(`${line.run} ${kind}`);
    if (line.goesOn && before) {
      before.text += line.text;
      before.until = line.at;
      continue;
    }
    const did = { ...base, kind, text: line.text } as const;
    words.set(`${line.run} ${kind}`, did);
    all.push(did);
  }
  return { all: all.map(heldIn), room };
}

const HELD: [refusal: string, says: string][] = [[NOT_READ, "It had not read a message yet, so it goes on."], [NOT_ANSWERED, "It had not answered you yet, so it goes on."]];

/** Orchard lets no agent end before it read what came for it. That is no fault, and its words are for the agent. */
function heldIn(did: Did): Did {
  const answer = did.kind === "problem" ? did.text : did.kind === "step" && did.step.does === "call" && did.step.state === "failed" ? did.step.got : undefined;
  const says = HELD.find(([refusal]) => answer?.includes(refusal))?.[1];
  return says === undefined ? did : { kind: "held", key: did.key, run: did.run, at: did.at, until: did.until, text: says };
}

/** Helpers and background commands that run now. */
export const beside = (all: Did[], run: number | undefined): StepDid[] =>
  all.filter((did): did is StepDid => did.run === run && did.kind === "step" && did.step.state === "running" && (did.step.does === "helper" || did.step.background === true));

/** What a helper did stands within it. If nothing else is known of that helper, it stands with the rest. */
export function within(all: Did[]): { top: Did[]; of: (did: Did) => Did[] } {
  const parents = new Set(all.flatMap((did) => (did.kind === "step" ? [did.step.id] : [])));
  const inside = new Map<string, Did[]>();
  const top = all.filter((did) => {
    const parent = did.kind === "step" ? did.step.within : undefined;
    if (parent === undefined || !parents.has(parent)) return true;
    inside.set(parent, [...inside.get(parent) ?? [], did]);
    return false;
  });
  return { top, of: (did) => (did.kind === "step" ? inside.get(did.step.id) ?? [] : []) };
}

const OWN: [does: string, says: string][] = [["orchard get_brief", "Read the brief"], ["orchard take_messages", "Looked for messages"]];

/** What a run does only to hear from Orchard: it says which tools it has, reads its brief and looks for messages. */
const isOwn = (did: Did) => (did.kind === "step" ? did.step.state === "done" && OWN.some(([does]) => does === did.text) : did.kind === "note" && did.text.startsWith("Connected. Tools: "));

/** The same, with what was only between the run and Orchard in one line wherever nothing else came between. */
export type Shown = Did | { kind: "own"; key: string; text: string; all: Did[] };
export function inShort(all: Did[]): Shown[] {
  const out: Shown[] = [];
  for (const did of all) {
    const before = out.at(-1);
    if (!isOwn(did)) out.push(did);
    else if (before?.kind === "own") before.all.push(did);
    else out.push({ kind: "own", key: `own ${did.key}`, text: "", all: [did] });
  }
  return out.map((one) => (one.kind === "own" ? { ...one, text: OWN.find(([does]) => one.all.some(({ text }) => text === does))?.[1] ?? "Connected" } : one));
}

export interface Tally { commands: number; files: number; other: number; failed: number }

export function tally(all: Did[]): Tally {
  const files = new Set<string>();
  const sum = { commands: 0, other: 0, failed: 0 };
  for (const did of all) {
    if (did.kind !== "step") continue;
    if (did.step.does === "command") sum.commands++;
    else if (did.step.does === "edit") for (const { path } of did.step.edits ?? []) files.add(path);
    else if (did.step.does !== "thought" && !isOwn(did)) sum.other++;
    if (did.step.state === "failed") sum.failed++;
  }
  return { ...sum, files: files.size };
}

/** From the first to the last of it. One that began early can end last, but hardly before the last fifty. */
const lasted = (all: Did[]) => Math.max(...all.slice(-50).map(({ until }) => Date.parse(until))) - Date.parse(all[0]!.at);

/** So many steps of an agent at work are in sight. */
const NEWEST = 5;
/** Where the newest steps begin, if it is worth folding what is before them. */
export const newestFrom = (many: number): number => (many > NEWEST + 1 ? many - NEWEST : 0);

/** Waits in line: no agent has read it. */
export const isWaiting = ({ from, state }: Spoken) => from === "owner" && state === "waits";

/**
 * The rows of a conversation, oldest first. In a run that is over, everything it did up to the next words of the owner is
 * one line, and below that its answers. Without an answer its words are what it says to people, so all of them stay in sight. A problem and
 * an end that came too early always do. While it works, its words and problems come one by one, and what it does between them is a line each. `run` is the newest one, and `live` says that it works.
 * A run that a mark ended stands above it with all it did, also with what came a moment later. So does a run that the owner
 * interrupted with their words, whose end Orchard notes only after them.
 */
export function rows<M extends Spoken>(talk: M[], all: Did[], run: Run | undefined, live: boolean, marks: LeadMark[] = []): Row<M>[] {
  const out: Row<M>[] = [];
  const messages: (M | LeadMark)[] = [...talk.filter((one) => !isWaiting(one)), ...marks];
  // A mark stands below the messages of its moment, which were there first.
  if (marks.length) messages.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  let next = 0;
  // Everything between two messages of the owner that belongs to one run.
  let part: { run: number | undefined; events: (Did | { kind: "answer"; message: M })[] } | undefined;
  const close = () => {
    const now = part;
    part = undefined;
    if (!now?.events.length) return;
    const [first] = now.events;
    const answers = now.events.flatMap((one) => (one.kind === "answer" ? [one.message] : []));
    const works = live && now.run === run?.generation;
    const by = answers[0]?.by ?? (now.run === run?.generation ? run?.accountId : undefined);
    const key = first!.kind === "answer" ? `a${first!.message.n}` : first!.key;
    out.push({ kind: "who", key: `who ${key}`, run: now.run, by, at: first!.kind === "answer" ? first!.message.at : first!.at, ...(answers[0]?.ran && { ran: answers[0].ran }) });
    if (works) {
      let work: Extract<Row<M>, { kind: "work" }> | undefined;
      for (const one of now.events) {
        if (one.kind === "answer") out.push({ kind: "answer", key: `a${one.message.n}`, message: one.message });
        else if (one.kind === "said" || one.kind === "problem" || one.kind === "held") out.push({ kind: one.kind, key: one.key, text: one.text, at: one.at });
        else if (work) { work.all.push(one); work.lasted = lasted(work.all); continue; }
        else { out.push(work = { kind: "work", key: `work ${one.key}`, run: one.run, all: [one], live: false, lasted: lasted([one]) }); continue; }
        work = undefined;
      }
      return;
    }
    const did = now.events.filter((one) => one.kind !== "answer");
    const aside = (one: Did) => one.kind === "problem" || one.kind === "held" || one.kind === "said" && !answers.length;
    const rest = did.filter((one) => !aside(one));
    if (rest.length) out.push({ kind: "work", key: `work ${rest[0]!.key}`, run: rest[0]!.run, all: rest, live: false, lasted: lasted(did) });
    for (const one of did) if (aside(one) && one.kind !== "step" && one.kind !== "note") out.push({ kind: one.kind, key: one.key, text: one.text, at: one.at });
    for (const message of answers) out.push({ kind: "answer", key: `a${message.n}`, message });
  };
  const say = (message: M | LeadMark) => {
    if ("what" in message) {
      close();
      out.push({ kind: "mark", key: `mark ${message.n}`, mark: message });
    } else if (message.from === "owner") {
      close();
      out.push({ kind: "owner", key: `m${message.id ?? message.n}`, message });
    } else (part ??= { run: undefined, events: [] }).events.push({ kind: "answer", message });
  };
  const lastDid = new Map(all.flatMap((did, i) => (did.kind === "note" ? [] : [[did.run, i] as const])));
  for (const [i, did] of all.entries()) {
    const isEnd = !(live && did.run === run?.generation) && part?.run === did.run && i > (lastDid.get(did.run) ?? -1);
    for (; next < messages.length && messages[next]!.at <= did.at; next++) {
      const one = messages[next]!;
      if ("what" in one ? one.ended !== undefined && did.run <= one.ended : isEnd && one.from === "owner") break;
      say(one);
    }
    if (part && part.run !== undefined && part.run !== did.run) close();
    part ??= { run: did.run, events: [] };
    part.run ??= did.run;
    part.events.push(did);
  }
  for (; next < messages.length; next++) say(messages[next]!);
  close();
  const last = out.at(-1);
  if (live && last?.kind === "work" && last.run === run?.generation) last.live = true;
  if (!live && run && (run.ending ?? "finished") !== "finished" && run.ending !== "asked") {
    const after = out.findLastIndex((row) => row.kind !== "mark" || !(row.mark.ended === run.generation || run.endedAt !== undefined && row.mark.at >= run.endedAt)) + 1;
    out.splice(after, 0, { kind: "ended", key: `ended ${run.generation}` });
  }
  return out;
}

/**
 * Lets work go by the name that it had before while more of it comes in at both ends. Else what the owner opened in it would
 * close. `names` says under which one each thing was, and learns the new ones.
 */
export function named<M extends Spoken>(list: Row<M>[], names: Map<string, string>): Row<M>[] {
  const taken = new Set<string>();
  return list.map((row) => {
    if (row.kind !== "work") return row;
    let key = row.all.map((did) => names.get(did.key)).find((name) => name !== undefined && !taken.has(name)) ?? row.key;
    while (taken.has(key)) key += " again";
    taken.add(key);
    for (const did of row.all) names.set(did.key, key);
    return { ...row, key };
  });
}

/** From when on both the talk and the log are here. What is older has a gap in one of them, so it waits for more. */
export function reaches(talk: { at: string }[], allTalk: boolean, lines: LogLine[], allLines: boolean): string | undefined {
  const ends = [allTalk ? undefined : talk[0]?.at, allLines ? undefined : lines[0]?.at].filter((at) => at !== undefined);
  return ends.length ? ends.sort().at(-1) : undefined;
}
