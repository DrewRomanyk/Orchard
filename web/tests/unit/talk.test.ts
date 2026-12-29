// Guards nothing
import assert from "node:assert/strict";
import { test } from "node:test";
import { NOT_ANSWERED, NOT_READ } from "../../src/api/generated.ts";
import type { AgentStep, LeadMark, LogLine, Run } from "../../src/api/types.ts";
import { chunked, type Chunk } from "../../src/talk/chunks.ts";
import { patchOf, valueIn } from "../../src/talk/data.ts";
import { beside, inShort, named, newestFrom, reaches, read, rows, tally, within, type Did, type Spoken } from "../../src/talk/steps.ts";

const at = (minute: number) => `2026-12-25T10:${String(minute).padStart(2, "0")}:00Z`;
let n = 0;
const line = (minute: number, kind: LogLine["kind"], text: string, step?: Partial<AgentStep>, more: Partial<LogLine> = {}): LogLine =>
  ({ n: ++n, run: 1, at: at(minute), kind, text, ...(step && { step: { id: `s${n}`, does: "command", state: "done", ...step } }), ...more });
const run = (generation: number, more: Partial<Run> = {}): Run => ({ generation, accountId: "acc", ownLogins: false, startedAt: at(0), publication: 0, revision: 0, ...more });
const owner = (n: number, minute: number, state = "answered"): Spoken => ({ n, from: "owner", by: "Drew", at: at(minute), text: `Asks ${n}`, state });
const agent = (n: number, minute: number): Spoken => ({ n, from: "agent", by: "acc", at: at(minute), text: `Says ${n}` });
/** What stands on the page, in short. */
const shape = (talk: Spoken[], all: Did[], newest: Run | undefined, live = false, marks: LeadMark[] = []) => rows(talk, all, newest, live, marks).map((row) =>
  row.kind === "work" ? `work ${row.all.length}${row.live ? " live" : ""}` : row.kind === "owner" || row.kind === "answer" ? row.message.text : row.kind === "said" ? `said ${row.text}` : row.kind);

test("the lines of one step make one, with all that they said of it", () => {
  const { all } = read([
    line(1, "ran", "npm test", { id: "a", state: "running", given: "{}", background: true }),
    line(1, "ran", "ls", { id: "b", state: "running" }),
    line(3, "ran", "npm test -- --all", { id: "a", state: "failed", code: 1, got: "No", more: true }),
  ]);
  assert.equal(all.length, 2);
  const [first] = all;
  assert.ok(first?.kind === "step");
  assert.equal(first.text, "npm test -- --all");
  assert.deepEqual([first.step.state, first.step.given, first.step.got, first.step.code, first.step.background, first.until], ["failed", "{}", "No", 1, true, at(3)]);
  assert.equal(first.whole.length, 1);
  // Two runs can use the same name for a step.
  assert.equal(read([line(1, "ran", "x", { id: "a" }), line(2, "ran", "x", { id: "a" }, { run: 2 })]).all.length, 2);
});

test("words that go on make one text, whatever the tool did meanwhile", () => {
  const { all } = read([
    line(1, "said", "The cache "), line(1, "ran", "ls", { state: "running" }), line(2, "said", "is missing.", undefined, { goesOn: true }), line(3, "said", "Done."),
  ]);
  assert.deepEqual(all.map((did) => did.text), ["The cache is missing.", "ls", "Done."]);
  // The beginning of it is on an older page.
  assert.deepEqual(read([line(2, "said", "is missing.", undefined, { goesOn: true })]).all.map((did) => did.text), ["is missing."]);
});

test("lines without a step say what they are by their kind, and what the closed room printed stands apart", () => {
  const { all, room } = read([
    line(1, "ran", "cargo test"), line(1, "edited", "a.rs, b.rs"), line(1, "orchard", "orchard get_brief"), line(1, "orchard", "orchard list_tasks: {\"state\":\"open\"}"),
    line(1, "orchard", "Save 3: Bells"), line(1, "room", "warning"), line(1, "problem", "It lost some lines."),
  ]);
  assert.deepEqual(all.map((did) => (did.kind === "step" ? did.step.does : did.kind)), ["command", "edit", "call", "call", "note", "problem"]);
  assert.deepEqual(all.map((did) => did.kind === "step" ? did.step.given : undefined).filter(Boolean), ["{\"state\":\"open\"}"]);
  assert.deepEqual(room.map(({ text }) => text), ["warning"]);
});

test("the rest of a long call belongs to the call and not to the note before it", () => {
  const { all } = read([
    line(1, "orchard", "Connected."), line(1, "orchard", "orchard get_brief: {\"text\":"), line(2, "orchard", "\"long\"}", undefined, { goesOn: true }),
    line(3, "orchard", "Save 3: "), line(3, "orchard", "Bells", undefined, { goesOn: true }),
  ]);
  assert.deepEqual(all.map((did) => did.text), ["Connected.", "orchard get_brief", "Save 3: Bells"]);
  const [, call] = all;
  assert.ok(call?.kind === "step");
  assert.deepEqual([call.step.given, call.until], ["{\"text\":\"long\"}", at(2)]);
});

test("the end of a run that the owner interrupted with their words stands above them", () => {
  const { all } = read([
    line(1, "ran", "npm test", { id: "a", state: "running" }), line(2, "said", "I wait for it."),
    line(5, "ran", "npm test", { id: "a", state: "running" }), line(5, "orchard", "You interrupted it."), line(5, "orchard", "It goes on with its edits."),
    line(6, "said", "Then so.", undefined, { run: 2 }), line(7, "orchard", "Saved."),
  ].map((one) => (one.text === "Saved." ? { ...one, run: 2 } : one)));
  const talk = [owner(1, 4)];
  assert.deepEqual(shape(talk, all, run(2), true), ["who", "work 3", "said I wait for it.", "Asks 1", "who", "said Then so.", "work 1 live"]);
  // While it works, its notes come below whatever was there before them.
  const works = read([line(1, "ran", "ls", {}), line(5, "orchard", "Saved.")]).all;
  assert.deepEqual(shape(talk, works, run(1), true), ["who", "work 1", "Asks 1", "who", "work 1 live"]);
  // Whatever it did or said after them did come after them.
  const more = read([line(1, "ran", "ls", {}), line(5, "orchard", "Saved."), line(6, "ran", "pwd", {})]).all;
  assert.deepEqual(shape(talk, more, run(1, { endedAt: at(8), ending: "finished" })), ["who", "work 1", "Asks 1", "who", "work 2"]);
});

test("a run that is over is one line and its answers, between the words of the owner", () => {
  const { all } = read([
    line(1, "said", "I look."), line(2, "ran", "ls", {}), line(9, "ran", "late", {}),
    line(21, "said", "Again.", undefined, { run: 2 }), line(22, "said", "That is all.", undefined, { run: 2 }),
  ]);
  const talk = [owner(1, 0), agent(2, 8), owner(3, 20)];
  assert.deepEqual(shape(talk, all, run(2, { endedAt: at(23), ending: "finished" })), ["Asks 1", "who", "work 3", "Says 2", "Asks 3", "who", "said Again.", "said That is all."]);
  assert.deepEqual(shape(talk, all, run(2, { endedAt: at(23), ending: "lost" })).at(-1), "ended");
  // Without an answer its words are what it says to people, so none of them folds, and the rest is one line however often it spoke.
  const worker = read([line(1, "said", "I look."), line(2, "ran", "ls", {}), line(3, "said", "There it is."), line(6, "ran", "npm test", {}), line(7, "said", "Done.")]).all;
  assert.deepEqual(shape([], worker, run(1, { endedAt: at(8), ending: "finished" })), ["who", "work 2", "said I look.", "said There it is.", "said Done."]);
  // The time that it took counts the words too.
  assert.deepEqual(rows([], worker, run(1, { endedAt: at(8) }), false).flatMap((row): (string | number)[] => (row.kind === "work" ? [row.lasted] : row.kind === "said" ? [row.at] : [])), [6 * 60_000, at(1), at(3), at(7)]);
  // Whoever has no log still sees the talk.
  assert.deepEqual(shape(talk, [], undefined), ["Asks 1", "who", "Says 2", "Asks 3"]);
});

test("while it works its words come one by one, and what is at its end is at work", () => {
  const lines = [line(1, "said", "I look."), line(2, "ran", "ls", {}), line(2, "ran", "cat", {}), line(3, "said", "There it is."), line(4, "ran", "npm test", { state: "running" })];
  assert.deepEqual(shape([owner(1, 0)], read(lines).all, run(1), true), ["Asks 1", "who", "said I look.", "work 2", "said There it is.", "work 1 live"]);
  assert.deepEqual(shape([owner(1, 0)], read(lines.slice(0, 4)).all, run(1), true).at(-1), "said There it is.");
});

test("an agent that wanted to end before it read a message goes on, and nothing of that is in red", () => {
  const refused = `${NOT_READ} Nothing was proposed, and your run goes on. Call take_messages, do what the message needs, and then finish.`;
  const { all } = read([
    // Of a real tool, and below that of a played one or a plugin.
    line(1, "orchard", "orchard finish_phase", { id: "end", does: "call", state: "running", given: "{}" }), line(1, "orchard", "orchard finish_phase", { id: "end", does: "call", state: "failed", got: refused }),
    line(2, "problem", `orchard finish_phase: ${refused}`), line(3, "problem", `orchard finish: ${NOT_ANSWERED} Call take_messages`),
    // Another no stays what it is, also a command that only prints these words.
    line(4, "orchard", "orchard finish_phase", { does: "call", state: "failed", got: "`review` is missing." }), line(5, "ran", "grep", { state: "failed", got: refused }),
  ]);
  assert.deepEqual(all.map(({ kind }) => kind), ["held", "held", "held", "step", "step"]);
  assert.deepEqual(all.slice(0, 3).map(({ text }) => text), ["It had not read a message yet, so it goes on.", "It had not read a message yet, so it goes on.", "It had not answered you yet, so it goes on."]);
  assert.equal(tally(all).failed, 2);
  // It never folds, as a problem.
  assert.deepEqual(shape([], all, run(1), true), ["who", "held", "held", "held", "work 2 live"]);
  assert.deepEqual(shape([], all, run(1, { endedAt: at(9), ending: "failed" })), ["who", "work 2", "held", "held", "held", "ended"]);
});

test("a problem never folds, at work and afterwards", () => {
  const { all } = read([line(1, "ran", "ls", {}), line(2, "problem", "No save can hold it."), line(3, "ran", "npm test", {}), line(4, "said", "Done.")]);
  assert.deepEqual(shape([], all, run(1), true), ["who", "work 1", "problem", "work 1", "said Done."]);
  assert.deepEqual(shape([], all, run(1, { endedAt: at(5), ending: "finished" })), ["who", "work 2", "problem", "said Done."]);
  // Also in a run that answers, whose other words fold.
  assert.deepEqual(shape([agent(1, 5)], all, run(1, { endedAt: at(6), ending: "finished" })), ["who", "work 3", "problem", "Says 1"]);
});

test("a line across the conversation stands where the owner drew it, below what it ended", () => {
  const mark = (n: number, minute: number, ended?: number): LeadMark => ({ n, at: at(minute), what: "refreshed", ...(ended !== undefined && { ended }) });
  const talk = [owner(1, 0), agent(2, 3), owner(3, 10)];
  const { all } = read([line(1, "ran", "ls"), line(5, "problem", "Stops."), line(11, "said", "Again.", undefined, { run: 2 })]);
  const over = run(2, { endedAt: at(12), ending: "finished" });
  assert.deepEqual(shape(talk, all.slice(0, 1), over, false, [mark(1, 3)]), ["Asks 1", "who", "work 1", "Says 2", "mark", "Asks 3"], "below the message of the same moment");
  // What a run still did while it was stopped does not stand in the new conversation, and neither does how it ended.
  assert.deepEqual(shape(talk, all, over, false, [mark(1, 4, 1)]), ["Asks 1", "who", "work 1", "problem", "Says 2", "mark", "Asks 3", "who", "said Again."]);
  const stopped = run(1, { endedAt: at(5), ending: "stopped" });
  assert.deepEqual(shape(talk.slice(0, 2), all.slice(0, 2), stopped, false, [mark(1, 4, 1)]).slice(-2), ["ended", "mark"]);
  assert.deepEqual(shape(talk.slice(0, 2), all.slice(0, 2), stopped, false, [mark(1, 4, 1), mark(2, 8)]).slice(-3), ["ended", "mark", "mark"]);
  assert.deepEqual(shape(talk.slice(0, 2), all.slice(0, 2), stopped, false, [mark(1, 4)]).slice(-1), ["ended"], "it was drawn before that run ended");
  // The one that waits is what the fresh conversation begins with, so the page draws it below.
  assert.deepEqual(shape([owner(1, 0, "waits")], [], undefined, false, [mark(1, 1)]), ["mark"]);
});

test("the newest five steps are in sight, and one alone is not worth a fold", () => {
  assert.deepEqual([0, 5, 6, 7, 28].map(newestFrom), [0, 0, 0, 2, 23]);
});

test("what is only between a run and Orchard is one line, as long as nothing else comes between", () => {
  const { all } = read([
    line(1, "orchard", "Connected. Tools: get_brief, take_messages"), line(1, "orchard", "orchard get_brief"), line(1, "orchard", "orchard take_messages: {}"), line(1, "ran", "ls"),
    line(1, "orchard", "orchard take_messages"), line(1, "orchard", "orchard take_messages", { does: "call", state: "failed" }), line(1, "orchard", "orchard finish_phase"),
  ]);
  const shown = inShort(all);
  assert.deepEqual(shown.map(({ text }) => text), ["Read the brief", "ls", "Looked for messages", "orchard take_messages", "orchard finish_phase"]);
  assert.deepEqual(inShort(all.slice(0, 1)).map(({ text }) => text), ["Connected"], "nothing else is known of that run yet");
  // Nothing of it is lost.
  assert.deepEqual(shown.flatMap((one) => (one.kind === "own" ? one.all : [one])), all);
  assert.deepEqual(tally(all), { commands: 1, files: 0, other: 2, failed: 1 });
});

test("a message that nobody read is no row, because it waits at the end", () => {
  assert.deepEqual(shape([owner(1, 0), owner(2, 1, "waits")], [], undefined), ["Asks 1"]);
});

test("helpers and what goes on behind stand apart while they run, and what a helper did stands in it", () => {
  const { all } = read([
    line(1, "ran", "Looks", { id: "h", does: "helper", state: "running" }), line(1, "ran", "grep", { within: "h" }), line(1, "ran", "watch", { id: "w", background: true, state: "running" }),
    line(1, "ran", "npm test", { state: "running" }), line(1, "ran", "ended", { background: true }), line(1, "ran", "lost", { within: "nobody" }),
  ]);
  assert.deepEqual(beside(all, 1).map(({ text }) => text), ["Looks", "watch"]);
  assert.deepEqual(beside(all, 2), []);
  const { top, of } = within(all);
  assert.deepEqual(top.map((did) => did.text), ["Looks", "watch", "npm test", "ended", "lost"]);
  assert.deepEqual(of(top[0]!).map((did) => did.text), ["grep"]);
});

test("the closed line counts commands, each file once, and what failed", () => {
  const edit = (path: string) => line(1, "edited", path, { does: "edit", edits: [{ path }] });
  const { all } = read([line(1, "ran", "a", {}), line(1, "ran", "b", { state: "failed" }), edit("x"), edit("x"), edit("y"), line(1, "ran", "t", { does: "thought" }), line(1, "ran", "read z", { does: "read" })]);
  assert.deepEqual(tally(all), { commands: 2, files: 2, other: 1, failed: 1 });
});

test("only what both the talk and the log reach is shown", () => {
  assert.equal(reaches([owner(1, 5)], true, [line(1, "said", "x")], true), undefined);
  assert.equal(reaches([owner(1, 5)], false, [line(1, "said", "x")], true), at(5));
  assert.equal(reaches([owner(1, 5)], false, [line(8, "said", "x")], false), at(8));
});

test("a list of equal objects is a table, an object is pairs, and any other text stays text", () => {
  const table = valueIn('[{"a":1,"b":"x"},{"a":2}]');
  assert.ok(table?.kind === "table");
  assert.deepEqual([table.names, table.rows[1]![1]], [["a", "b"], undefined]);
  assert.equal(valueIn('[{"a":1},{"b":1},{"c":1}]')?.kind, "list");
  assert.equal(valueIn('{"a":{"b":[1]}}')?.kind, "pairs");
  for (const text of ["", "words", "12", "[]", "{}", "{a: 1}", "[12", '{"big": 12345678901234567890}', `[${"[".repeat(200_000)}`]) assert.equal(valueIn(text), undefined, text.slice(0, 40));
  assert.ok(valueIn('{"id": "12345678901234567890"}'));
});

test("an edit shows only the lines that are others", () => {
  assert.equal(patchOf("a\nb\nc\n", "a\nx\nc\nd\n"), " a\n-b\n+x\n c\n+d");
  assert.equal(patchOf(undefined, "a\nb"), "+a\n+b");
  assert.equal(patchOf("a", undefined), "-a");
  const many = Array.from({ length: 1500 }, (_, i) => `line ${i}`).join("\n");
  assert.equal(patchOf(many, many.replaceAll("line", "word")).split("\n").length, 3000);
  // Too many to compare each with each: all that went, then all that came.
  assert.equal(patchOf(many, many.replaceAll(/line (\d*[13579])$/gm, "word $1")).split("\n").filter((line) => line.startsWith(" ")).length, 1);
});

test("work keeps its name while more of it comes in at both ends, and when its run ends", () => {
  n = 0;
  const lines = [line(1, "ran", "a", { id: "x", state: "running" }), line(2, "ran", "b"), line(3, "ran", "a", { id: "x" }), line(4, "said", "Now"), line(5, "ran", "c")];
  const names = new Map<string, string>();
  const keys = (some: LogLine[], live = true) => named(rows([], read(some).all, run(1), live), names).filter(({ kind }) => kind === "work").map(({ key }) => key);
  const before = keys(lines.slice(1, 4));
  assert.equal(before.length, 1);
  const [first, second] = keys(lines);
  assert.equal(first, before[0]);
  assert.notEqual(second, first);
  assert.deepEqual(keys(lines, false), [first]);
  // A step goes by what its tool calls it, so its first line can come later.
  assert.equal(read(lines.slice(2)).all[0]!.key, read(lines).all[0]!.key);
});

test("a chunk keeps its rows while the list grows at both ends", () => {
  const keys = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => `k${from + i}`);
  let chunks: Chunk[] = chunked([], keys(100, 220), 50);
  const all = () => chunks.flatMap((chunk) => chunk.keys);
  assert.deepEqual(chunks.map((chunk) => chunk.keys.length), [50, 50, 20]);
  const before = structuredClone(chunks);
  chunks = chunked(chunks, keys(100, 260), 50);
  assert.deepEqual(chunks.slice(0, 2), before.slice(0, 2));
  assert.equal(chunks[2]!.id, before[2]!.id);
  assert.deepEqual(chunks.map((chunk) => chunk.keys.length), [50, 50, 50, 10]);
  chunks = chunked(chunks, keys(30, 260), 50);
  assert.deepEqual(chunks.map(({ id }) => id), [...new Set(chunks.map(({ id }) => id))]);
  assert.deepEqual(chunks.find(({ id }) => id === before[0]!.id), before[0]);
  assert.deepEqual(all(), keys(30, 260));
  // Rows can also go, such as the last words of a run that turn into its answer.
  chunks = chunked(chunks, keys(30, 255), 50);
  assert.deepEqual(all(), keys(30, 255));
  assert.deepEqual(chunked(chunks, ["other"], 50).flatMap((chunk) => chunk.keys), ["other"]);
});
