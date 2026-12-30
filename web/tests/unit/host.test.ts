// Guards tap, data: one tap sends one request, and keeps its ID
import assert from "node:assert/strict";
import { test } from "node:test";
import { Host, together, type Read } from "../../src/api/host.ts";
import { keptIn, type Kept } from "../../src/api/kept.ts";
import { inMemory } from "../../src/api/key.ts";
import type { LogLine } from "../../src/api/types.ts";
import { storage } from "./storage.ts";
import { tab } from "./tab.ts";

const THING = "/api/thing" as Read<{ n: number }>;

interface Call {
  method: string;
  path: string;
  headers: Record<string, string>;
  body: Record<string, unknown> | undefined;
  answer: (status: number, body?: unknown) => void;
  drop: () => void;
}

/** A Host whose every answer the test decides. */
class Wire {
  calls: Call[] = [];
  thing = 1;
  /** The key of the session that the browser's cookie belongs to. Without it a page is signed out. */
  key = "token";
  /** What this browser kept. Every page of it shares this. */
  keep = inMemory("token");
  signedOut = false;
  up = true;
  /** What the Host's clock says, if it says so. */
  date: Date | undefined;
  streams: { send: (text: string) => void; drop: () => void; close: () => void; cursor: string | undefined }[] = [];
  /** A stream then stays open although the page gave it up. */
  deaf = false;
  /** Paths that wait for the test instead of answering at once. */
  held = new Set<string>();

  fetch = ((input: string, init: RequestInit = {}) => new Promise<Response>((resolve, reject) => {
    const headers = init.headers as Record<string, string>;
    const method = init.method ?? "GET";
    const call: Call = {
      method, path: input, headers, body: init.body ? JSON.parse(init.body as string) : undefined,
      answer: (status, body) => resolve(Response.json(body ?? {}, { status, headers: { ...(this.date && { date: this.date.toUTCString() }) } })),
      drop: () => reject(new TypeError("network")),
    };
    init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
    if (!this.up) return call.drop();
    const signedOut = this.signedOut || headers["x-orchard-page-key"] !== this.key;
    if (input === "/api/events") {
      if (signedOut) return call.answer(401, { error: "signed_out", message: "Bye" });
      const body = new ReadableStream<Uint8Array>({
        start: (controller) => {
          if (!this.deaf) init.signal?.addEventListener("abort", () => {
            try { controller.error(new DOMException("aborted", "AbortError")); } catch { /* already closed */ }
          });
          this.streams.push({
            cursor: headers["last-event-id"],
            send: (text) => controller.enqueue(new TextEncoder().encode(text)),
            drop: () => controller.error(new TypeError("network")),
            close: () => controller.close(),
          });
        },
      });
      return resolve(new Response(body, { status: 200 }));
    }
    this.calls.push(call);
    if (this.held.has(`${method} ${input}`)) return;
    if (input === "/api/session" && method === "POST" && !this.signedOut) return call.answer(200, { signedIn: true, owner: "Drew", ...(signedOut && { pageKey: this.key }) });
    if (input === "/api/session" && method === "GET") return call.answer(200, signedOut ? { signedIn: false } : { signedIn: true, owner: "Drew" });
    if (signedOut) return call.answer(401, { error: "signed_out", message: "Bye" });
    call.answer(200, { n: this.thing });
  })) as typeof fetch;

  posts = () => this.calls.filter((c) => c.method === "POST");
  reads = () => this.calls.filter((c) => c.path === THING);
}

/** Lets everything that is already on its way finish. It counts turns, not time, so a busy machine cannot fail a test. */
const settle = async () => {
  for (let turn = 0; turn < 20; turn++) await new Promise((done) => setImmediate(done));
};

async function open(more: ConstructorParameters<typeof Host>[0] = {}) {
  const wire = new Wire();
  let ids = 0;
  const host = new Host({ tabs: tab(), keep: wire.keep, ...more, fetch: wire.fetch, wait: () => new Promise((done) => setImmediate(done)), newId: () => `tap-${++ids}` });
  await host.open();
  await settle();
  assert.equal(host.status().online, true);
  return { wire, host };
}

/** The owner signs in with another code in another tab of this browser. */
function elsewhere(wire: Wire) {
  wire.key = "another";
  wire.keep.write("another");
}

test("a double tap sends one request", async () => {
  const { wire, host } = await open();
  wire.held.add("POST /api/act");
  const first = host.change("/api/act", { a: 1 });
  assert.equal(host.isBusy("/api/act"), true);
  assert.deepEqual(await host.change("/api/act", { a: 1 }), { kind: "ignored" });
  wire.posts()[0]!.answer(200, { n: 2 });
  assert.deepEqual(await first, { kind: "done", value: { n: 2 } });
  assert.equal(wire.posts().length, 1);
  assert.equal(wire.posts()[0]!.headers["x-orchard-page-key"], "token");
});

test("a tap that is seen to have happened is over, whatever becomes of its answer", async () => {
  for (const late of ["lost", "refused", "answered"]) {
    const { wire, host } = await open();
    wire.held.add("POST /api/act");
    const first = host.change("/api/act", { a: 1 });
    host.happened("/api/act");
    assert.equal(host.isBusy("/api/act"), false);
    const second = host.change("/api/act", { a: 1 });
    const [one, two] = wire.posts();
    assert.notEqual(two!.body!.requestId, one!.body!.requestId);
    if (late === "lost") one!.drop();
    if (late === "refused") one!.answer(409, { error: "outdated", message: "Old" });
    if (late === "answered") one!.answer(200, { n: 2 });
    assert.deepEqual(await first, { kind: "ignored" }, late);
    // The second one is still on its way, and nothing of the first one stands for it.
    assert.deepEqual([host.isBusy("/api/act"), host.isUnsure("/api/act")], [true, false], late);
    two!.answer(200, { n: 3 });
    assert.deepEqual(await second, { kind: "done", value: { n: 3 } }, late);
  }
});

test("each new tap has its own ID", async () => {
  const { wire, host } = await open();
  await host.change("/api/act", { a: 1 });
  await host.change("/api/act", { a: 1 });
  assert.deepEqual(wire.posts().map((c) => c.body!.requestId), ["tap-1", "tap-2"]);
});

test("a tap without an answer keeps its ID when it is repeated, and only then", async () => {
  const { wire, host } = await open();
  wire.held.add("POST /api/act");
  const lost = host.change("/api/act", { a: 1 });
  wire.posts()[0]!.drop();
  assert.deepEqual(await lost, { kind: "unknown" });
  assert.equal(host.status().online, false);
  await settle();
  assert.equal(host.status().online, true);
  wire.held.clear();
  await host.change("/api/act", { a: 1 });
  await host.change("/api/act", { a: 1 });
  assert.deepEqual(wire.posts().map((c) => c.body!.requestId), ["tap-1", "tap-1", "tap-2"]);

  wire.held.add("POST /api/act");
  const again = host.change("/api/act", { a: 1 });
  wire.posts().at(-1)!.drop();
  await again;
  await settle();
  wire.held.clear();
  await host.change("/api/act", { a: 2 });
  assert.equal(wire.posts().at(-1)!.body!.requestId, "tap-4", "another change is another tap");
});

test("what was sent stays as it was until it is known what became of it", async () => {
  const { wire, host } = await open();
  const body = { a: 1, b: "as it was" };
  assert.equal(host.sentTo("/api/act"), undefined);
  wire.held.add("POST /api/act");
  const lost = host.change("/api/act", body);
  assert.equal(host.sentTo("/api/act"), undefined, "nothing is lost yet");
  assert.equal(host.tappedAt("/api/act"), body, "but it is known what goes out");
  wire.posts()[0]!.drop();
  await lost;
  await settle();
  assert.equal(host.sentTo("/api/act"), body);
  const again = host.change("/api/act", host.sentTo("/api/act")!);
  assert.equal(host.sentTo("/api/act"), body, "also while it goes out again");
  assert.equal(host.tappedAt("/api/act"), body);
  assert.deepEqual(wire.posts()[1]!.body, wire.posts()[0]!.body);
  wire.posts()[1]!.answer(409, { error: "outdated", message: "Something changed." });
  await again;
  assert.equal(host.sentTo("/api/act"), undefined, "a refusal says that it did not happen");
  assert.equal(host.tappedAt("/api/act"), undefined);
});

test("whoever listens hears what is news and what follows at once from the owner", async () => {
  const { wire, host } = await open();
  const heard: boolean[] = [];
  host.subscribe((isNews) => heard.push(isNews));
  const since = () => heard.splice(0);
  host.setDraft("note", "Ring");
  assert.deepEqual(since(), [false], "they write");
  const sent = host.change("/api/act", {});
  assert.deepEqual(since(), [false], "they tap");
  wire.posts()[0]!.answer(200, {});
  await sent;
  assert.equal(since().at(-1), true, "the answer");
  host.watch(THING);
  await settle();
  assert.deepEqual(new Set(since()), new Set([true]), "what loads");
});

test("a refusal gives the Host's words and loads everything again", async () => {
  const { wire, host } = await open();
  host.watch(THING);
  await settle();
  const before = wire.reads().length;
  wire.held.add("POST /api/act");
  const tap = host.change("/api/act", {});
  wire.thing = 7;
  wire.posts()[0]!.answer(409, { error: "outdated", message: "The design changed." });
  assert.deepEqual(await tap, { kind: "refused", refusal: { error: "outdated", message: "The design changed." } });
  await settle();
  assert.equal(wire.reads().length, before + 1);
  assert.deepEqual(host.peek(THING).value, { n: 7 });
  assert.equal(host.status().online, true);
});

test("a failure without the Host's words is not taken for a refusal", async () => {
  const { wire, host } = await open();
  wire.held.add("POST /api/act");
  const tap = host.change("/api/act", {});
  wire.posts()[0]!.answer(502, "Bad gateway");
  assert.deepEqual(await tap, { kind: "unknown" });
});

test("an answer that was on its way before a change is not shown after it", async () => {
  const { wire, host } = await open();
  wire.held.add(`GET ${THING}`);
  host.watch(THING);
  await host.change("/api/act", {}, THING);
  assert.deepEqual(host.peek(THING).value, { n: 1 });
  wire.held.clear();
  wire.thing = 3;
  wire.reads()[0]!.answer(200, { n: 0 });
  const seen: unknown[] = [];
  host.subscribe(() => seen.push(host.peek(THING).value));
  await settle();
  assert.deepEqual(host.peek(THING).value, { n: 3 });
  assert.ok(!seen.some((v) => (v as { n: number }).n === 0));
});

test("after the owner's change it says until when the page can still show what was there before, also over a lost connection", async () => {
  const { wire, host } = await open();
  host.watch(THING);
  await settle();
  assert.equal(host.isRenewing(), false);
  wire.streams.at(-1)!.send('id: 1\ndata: {"tasks":[],"projects":[],"threads":[]}\n\n');
  assert.equal(host.isRenewing(), false, "what others change is news");
  await settle();
  wire.held.add(`GET ${THING}`);
  await host.change("/api/act", {});
  assert.equal(host.isRenewing(), true);
  await settle();
  wire.reads().at(-1)!.answer(200, { n: 2 });
  await settle();
  assert.deepEqual([host.isRenewing(), host.peek(THING).value], [false, { n: 2 }]);

  await host.change("/api/act", {});
  wire.streams.at(-1)!.drop();
  await settle();
  assert.deepEqual([host.status().online, host.isRenewing()], [false, true]);
  wire.held.clear();
  wire.reads().at(-1)!.answer(200, { n: 3 });
  await settle();
  assert.deepEqual([host.status().online, host.isRenewing()], [true, false]);
});

test("while everything loads after the owner's change, only what replaces an answer from after it is news of somebody else", async () => {
  const { wire, host } = await open();
  host.watch(THING);
  host.watch("/api/slow");
  await settle();
  const event = (n: number) => wire.streams.at(-1)!.send(`id: ${n}\ndata: {"tasks":[],"projects":[],"threads":[]}\n\n`);
  event(1);
  await settle();
  assert.equal(host.news(), 0, "at any other time every difference is news");
  wire.held.add("GET /api/slow");
  wire.thing = 2;
  await host.change("/api/act", {}, THING);
  await settle();
  assert.deepEqual([host.peek(THING).value, host.isRenewing(), host.news()], [{ n: 2 }, true, 0], "that is the owner's own change");
  wire.thing = 3;
  event(2);
  await settle();
  assert.deepEqual([host.peek(THING).value, host.isRenewing(), host.news()], [{ n: 3 }, true, 1]);
  await host.change("/api/act", {}, THING);
  await settle();
  assert.equal(host.news(), 1, "what was there is from before this one");

  wire.held.add(`GET ${THING}`).add("POST /api/act");
  const tap = host.change("/api/act", {}, THING);
  wire.posts().at(-1)!.answer(200, { n: 4 });
  await tap;
  await settle();
  assert.deepEqual([host.peek(THING).value, host.news()], [{ n: 4 }, 1]);
  wire.reads().at(-1)!.answer(200, { n: 5 });
  await settle();
  assert.deepEqual([host.peek(THING).value, host.isRenewing(), host.news()], [{ n: 5 }, true, 2], "the answer to the tap was read too");
});

test("whoever comes after a change gets nothing from before it, also if a load for nobody was still on its way", async () => {
  const { wire, host } = await open();
  const leave = host.watch(THING);
  await settle();
  wire.held.add(`GET ${THING}`);
  void host.again(THING);
  leave();
  await host.change("/api/act", {});
  assert.equal(host.peek(THING).value, undefined);
});

test("a second place that shows the same thing asks for it only if it is not there", async () => {
  const { wire, host } = await open();
  const first = host.watch(THING);
  await settle();
  const second = host.watch(THING);
  await settle();
  assert.equal(wire.reads().length, 1);
  wire.streams[0]!.send('id: 1\ndata: {"tasks":[],"projects":[]}\n\n');
  await settle();
  assert.equal(wire.reads().length, 2, "both follow the same changes");
  first();
  second();
  host.watch(THING);
  await settle();
  assert.equal(wire.reads().length, 3, "nobody kept it up to date meanwhile");
});

test("several reads count together once all are here, and a refused one speaks for them", () => {
  const refusal = { error: "forbidden", message: "No." } as const;
  assert.deepEqual(together({ a: { value: 1 }, b: {} }), {});
  assert.deepEqual(together({ a: { value: 0 }, b: { value: [] } }), { value: { a: 0, b: [] } });
  assert.deepEqual(together({ a: { value: 1 }, b: {}, c: { refusal } }), { refusal });
  assert.deepEqual(together({}), { value: {} });
});

test("every event loads again, and many at once do not pile up", async () => {
  const { wire, host } = await open();
  host.watch(THING);
  await settle();
  wire.held.add(`GET ${THING}`);
  const before = wire.reads().length;
  for (let i = 1; i <= 20; i++) wire.streams[0]!.send(`id: ${i}\ndata: {"tasks":[],"projects":[]}\n\n`);
  await settle();
  assert.equal(wire.reads().length, before + 1);
  wire.held.clear();
  wire.thing = 9;
  wire.reads().at(-1)!.answer(200, { n: 8 });
  await settle();
  assert.equal(wire.reads().length, before + 2, "one more, because things changed meanwhile");
  assert.deepEqual(host.peek(THING).value, { n: 9 });
});

test("a change that arrives in the instant in which a load ends is not lost", async () => {
  for (let turns = 0; turns < 8; turns++) {
    const { wire, host } = await open();
    let armed = true;
    host.subscribe(() => {
      if (!armed || host.peek(THING).value === undefined) return;
      armed = false;
      void (async () => {
        for (let turn = 0; turn < turns; turn++) await undefined;
        wire.thing = 2;
        void host.again(THING);
      })();
    });
    host.watch(THING);
    await settle();
    assert.deepEqual(host.peek(THING).value, { n: 2 }, `${turns} turns after the answer`);
  }
});

test("what one line of a log holds is loaded once, also if something changes while it is on its way", async () => {
  const { wire, host } = await open();
  const line = "/api/threads/h2/log/1" as Read<{ got: string }>;
  const asked = () => wire.calls.filter(({ path }) => path === line);
  wire.held.add(`GET ${line}`);
  host.watch(line);
  host.watch(THING);
  await settle();
  const others = wire.reads().length;
  wire.streams[0]!.send('id: 1\ndata: {"tasks":[],"projects":[]}\n\n');
  await settle();
  assert.equal(wire.reads().length, others + 1, "everything else is loaded again");
  asked()[0]!.answer(200, { got: "whole" });
  await settle();
  assert.deepEqual(host.peek(line), { value: { got: "whole" } });
  wire.streams[0]!.send('id: 2\ndata: {"tasks":[],"projects":[]}\n\n');
  await settle();
  assert.equal(asked().length, 1);
});

test("what one line of a log holds is asked for again if its answer was lost or refused", async () => {
  const { wire, host } = await open();
  const line = "/api/threads/h2/log/1" as Read<{ got: string }>;
  const asked = () => wire.calls.filter(({ path }) => path === line);
  wire.held.add(`GET ${line}`);
  host.watch(line);
  await settle();
  wire.streams[0]!.drop();
  await settle();
  assert.equal(asked().length, 2);
  asked()[1]!.answer(500, { error: "busy", message: "Not now." });
  await settle();
  wire.streams[1]!.send('id: 1\ndata: {"tasks":[],"projects":[]}\n\n');
  await settle();
  asked()[2]!.answer(200, { got: "whole" });
  await settle();
  assert.deepEqual(host.peek(line), { value: { got: "whole" } });
});

test("it reconnects with the last cursor and loads everything", async () => {
  const { wire, host } = await open();
  host.watch(THING);
  wire.streams[0]!.send('id: 41\ndata: {"tasks":[],"projects":[]}\n\nid: 4');
  await settle();
  wire.up = false;
  wire.streams[0]!.drop();
  await settle();
  await settle();
  assert.equal(host.status().online, false);
  assert.deepEqual(host.peek(THING).value, { n: 1 }, "what was shown stays readable");
  wire.thing = 2;
  wire.up = true;
  await settle();
  await settle();
  assert.equal(host.status().online, true);
  assert.equal(wire.streams.at(-1)!.cursor, "41", "half an event does not count");
  assert.deepEqual(host.peek(THING).value, { n: 2 });
});

test("a question that goes on to GitHub keeps nobody offline, and events do not repeat it", async () => {
  const { wire, host } = await open();
  const slow = "/api/tasks/t/pull-request" as Read<{ n: number }>;
  const asked = () => wire.calls.filter(({ path }) => path === slow).length;
  wire.held.add(`GET ${slow}`);
  host.watch(slow);
  await settle();
  wire.streams[0]!.send('id: 1\ndata: {"tasks":[],"projects":[]}\n\n');
  await settle();
  assert.equal(asked(), 1);
  wire.up = false;
  wire.streams[0]!.drop();
  await settle();
  await settle();
  wire.up = true;
  await settle();
  await settle();
  assert.equal(host.status().online, true);
  assert.equal(asked(), 2, "the first answer was lost with the connection");
  wire.calls.at(-1)!.answer(200, { n: 5 });
  await settle();
  assert.deepEqual(host.peek(slow).value, { n: 5 });
});

test("a pull request is looked at once, and again only when the owner says so", async () => {
  const { wire, host } = await open();
  const look = "/api/projects/p/pull-request?link=x" as Read<{ n: number }>;
  const asked = () => wire.calls.filter(({ path }) => path === look).length;
  const cut = async () => {
    wire.streams.at(-1)!.drop();
    await settle();
    await settle();
    assert.equal(host.status().online, true);
  };
  wire.held.add(`GET ${look}`);
  host.watch(look);
  await cut();
  assert.equal(asked(), 2, "the first answer was lost with the connection");
  wire.held.clear();
  wire.calls.at(-1)!.answer(200, { n: 5 });
  await settle();
  await cut();
  await host.change("/api/thing", {});
  await settle();
  assert.equal(asked(), 2);
  assert.deepEqual(host.peek(look).value, { n: 5 });
  await host.again(look);
  assert.equal(asked(), 3);
});

test("whoever comes back to a pull request while GitHub is still asked gets an answer, also if something changed meanwhile", async () => {
  const { wire, host } = await open();
  const look = "/api/projects/p/pull-request?link=x" as Read<{ n: number }>;
  wire.held.add(`GET ${look}`);
  host.watch(look)();
  await host.change("/api/thing", {});
  await settle();
  host.watch(look);
  wire.held.clear();
  wire.thing = 2;
  wire.calls.find(({ path }) => path === look)!.answer(200, { n: 1 });
  await settle();
  assert.deepEqual(host.peek(look).value, { n: 2 });
});

test("an answer and the word that there was none are never there together", async () => {
  const { wire, host } = await open();
  const look = "/api/projects/p/pull-request?link=x" as Read<{ n: number }>;
  wire.held.add(`GET ${look}`);
  host.watch(look);
  wire.calls.at(-1)!.drop();
  // Before the connection is back, which asks again by itself.
  while (host.look(look) !== "unanswered") await undefined;
  const seen: unknown[] = [];
  host.subscribe(() => {
    void (async () => {
      for (let turn = 0; turn < 8; turn++, await undefined) if (host.peek(look).value !== undefined) seen.push(host.look(look));
    })();
  });
  wire.held.clear();
  await settle();
  assert.deepEqual(host.peek(look).value, { n: 1 });
  assert.ok(seen.length > 0 && !seen.includes("unanswered"), String(seen));
});

test("a tool that hangs over the list of its models keeps nobody offline, and events ask again", async () => {
  const { wire, host } = await open();
  const slow = "/api/accounts/a/models" as Read<{ n: number }>;
  const asked = () => wire.calls.filter(({ path }) => path === slow).length;
  host.watch(slow);
  host.watch(THING);
  await settle();
  wire.streams[0]!.send('id: 1\ndata: {"tasks":[],"projects":[]}\n\n');
  await settle();
  assert.equal(asked(), 2);
  wire.held.add(`GET ${slow}`);
  wire.up = false;
  wire.streams[0]!.drop();
  await settle();
  await settle();
  assert.equal(host.status().online, false);
  wire.up = true;
  await settle();
  await settle();
  assert.equal(host.status().online, true);
  assert.equal(asked(), 3);
  assert.equal((await host.change("/api/act", {})).kind, "done");
  await settle();
  // A change came while it was asked, so the old answer does not count.
  wire.held.clear();
  wire.calls.filter(({ path }) => path === slow).at(-1)!.answer(200, { n: 5 });
  await settle();
  assert.equal(asked(), 4);
  assert.deepEqual(host.peek(slow).value, { n: 1 });
});

test("nothing is sent or kept while offline", async () => {
  const { wire, host } = await open();
  wire.up = false;
  wire.streams[0]!.drop();
  await settle();
  await settle();
  assert.deepEqual(await host.change("/api/act", {}), { kind: "ignored" });
  wire.up = true;
  await settle();
  await settle();
  assert.equal(host.status().online, true);
  assert.equal(wire.posts().length, 0);
});

test("losing the session clears everything but what the owner is writing", async () => {
  const { wire, host } = await open();
  host.watch(THING);
  host.setDraft("note", "private");
  await settle();
  wire.signedOut = true;
  wire.streams[0]!.send('data: {"tasks":[],"projects":[]}\n\n');
  await settle();
  assert.deepEqual(host.status().phase, { kind: "signed_out", ended: "itself" });
  assert.equal(host.peek(THING).value, undefined);
  assert.equal(host.draft("note"), "private");
  const streams = wire.streams.length;
  await settle();
  assert.equal(wire.streams.length, streams, "it stops following events");
});

test("an answer from an ended session changes nothing", async () => {
  const { wire, host } = await open();
  wire.held.add("POST /api/act");
  const tap = host.change("/api/act", {}, THING);
  wire.signedOut = true;
  wire.streams[0]!.drop();
  await settle();
  await settle();
  assert.equal(host.status().phase.kind, "signed_out");
  wire.posts()[0]!.answer(200, { n: 5 });
  assert.deepEqual(await tap, { kind: "ignored" });
  assert.equal(host.peek(THING).value, undefined);
});

test("a log starts with its newest page, asks only for what is new, and gives older pages on request", async () => {
  const wire = new Wire();
  const asked: string[] = [];
  let written = [1, 2, 3, 4, 5];
  const host = new Host({
    tabs: tab(),
    keep: wire.keep,
    fetch: ((path: string, init?: RequestInit) => {
      if (!path.startsWith("/api/log-of/log")) return wire.fetch(path, init);
      asked.push(path);
      const query = new URL(path, "http://x").searchParams;
      const some = (is: (n: number) => boolean) => written.filter(is).map((n) => ({ n }));
      const [after, before] = [query.get("after"), query.get("before")];
      const page = after !== null ? some((n) => n > Number(after)).slice(0, 2) : some((n) => n < Number(before ?? Infinity)).slice(-2);
      return Promise.resolve(Response.json(page));
    }) as typeof fetch,
  });
  await host.open();
  await settle();
  const path = "/api/log-of/log" as Read<LogLine[]>;
  host.watch(path);
  await settle();
  assert.deepEqual(asked, ["/api/log-of/log", "/api/log-of/log?after=5"]);
  const lines = () => host.peek(path).value?.map((l) => l.n);
  assert.deepEqual(lines(), [4, 5]);
  written = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  wire.streams[0]!.send('data: {"tasks":[],"projects":[]}\n\n');
  await settle();
  assert.deepEqual(lines(), [4, 5, 6, 7, 8, 9, 10], "more than one page came at once");
  assert.equal(host.peek(path).behind, undefined);
  await host.older(path);
  await host.older(path);
  await host.older(path);
  assert.deepEqual(lines(), written);
  assert.equal(asked.filter((one) => one.includes("before")).length, 2, "nothing comes before line 1");
});

test("a ping counts as life and loads nothing", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { wire, host } = await open({ silence: 60 });
  host.watch(THING);
  await settle();
  const before = wire.reads().length;
  for (let i = 0; i < 12; i++) {
    t.mock.timers.tick(59);
    wire.streams[0]!.send("event: ping\ndata: {}\n\n");
    await settle();
  }
  assert.equal(host.status().online, true);
  assert.equal(wire.streams.length, 1);
  assert.equal(wire.reads().length, before);
});

test("silence means offline, and a new stream is opened", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { wire, host } = await open({ silence: 40 });
  const seen: boolean[] = [];
  host.subscribe(() => seen.push(host.status().online));
  t.mock.timers.tick(39);
  await settle();
  assert.equal(host.status().online, true);
  assert.equal(wire.streams.length, 1);
  t.mock.timers.tick(1);
  await settle();
  assert.ok(seen.includes(false));
  assert.equal(wire.streams.length, 2);
});

/** A page that shows a thing whose first answer is not here yet, so it was never online. */
async function halfLoaded({ deaf = false, ...more }: ConstructorParameters<typeof Host>[0] & { deaf?: boolean } = {}) {
  const wire = Object.assign(new Wire(), { deaf });
  const host = new Host({ tabs: tab(), keep: wire.keep, ...more, fetch: wire.fetch, wait: () => new Promise((done) => setImmediate(done)) });
  wire.held.add(`GET ${THING}`);
  host.subscribe(() => { if (host.status().phase.kind === "signed_in" && !wire.reads().length) host.watch(THING); });
  await host.open();
  await settle();
  assert.equal(host.status().online, false);
  assert.equal(host.status().failedAt, undefined, "loading for long is no failure");
  assert.equal(wire.streams.length, 1);
  return { wire, host };
}

for (const how of ["drop", "close"] as const) {
  test(`a Host that goes away before everything has loaded is found out, if its stream does ${how}`, async () => {
    const { wire, host } = await halfLoaded();
    // The end comes behind something that nobody has looked at yet.
    wire.streams[0]!.send('id: 7\ndata: {"tasks":[],"projects":[]}\n\n');
    await settle();
    assert.equal(wire.reads().length, 1, "what the stream says waits until everything is here");
    wire.up = false;
    wire.streams[0]![how]();
    await settle();
    assert.ok(host.status().failedAt);
    assert.equal(host.status().heardAt, undefined, "nothing was here as a whole at any time");
    wire.held.clear();
    wire.up = true;
    await settle();
    await settle();
    assert.equal(host.status().online, true);
    assert.deepEqual(host.peek(THING).value, { n: 1 });
  });
}

test("what changes while everything loads for the first time is loaded once it is here", async () => {
  const { wire, host } = await halfLoaded();
  wire.streams[0]!.send('id: 7\ndata: {"tasks":[],"proj');
  wire.streams[0]!.send('ects":[]}\n\n');
  await settle();
  wire.reads()[0]!.answer(200, { n: 1 });
  await settle();
  assert.equal(wire.reads().length, 2, "it was asked for before the stream was open, so once more");
  assert.equal(host.status().online, false);
  wire.held.clear();
  wire.thing = 2;
  wire.reads()[1]!.answer(200, { n: 1 });
  await settle();
  assert.equal(host.status().online, true);
  assert.deepEqual(host.peek(THING).value, { n: 2 });
  assert.equal(wire.reads().length, 3);
  wire.streams[0]!.drop();
  await settle();
  assert.equal(wire.streams.at(-1)!.cursor, "7");
});

test("a Host that stays silent when the page asks who is signed in counts as away", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const wire = new Wire();
  wire.held.add("GET /api/session");
  const host = new Host({ tabs: tab(), keep: wire.keep, fetch: wire.fetch, silence: 40, wait: () => new Promise((done) => setImmediate(done)) });
  const opened = host.open();
  t.mock.timers.tick(39);
  await settle();
  assert.equal(host.status().phase.kind, "opening");
  t.mock.timers.tick(1);
  await settle();
  assert.equal(host.status().phase.kind, "unreachable");
  wire.held.clear();
  t.mock.timers.tick(40);
  await opened;
  await settle();
  assert.equal(host.status().phase.kind, "signed_in");
});

test("a Host that falls silent while a link signs in leaves no page that waits for ever", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const signedOut of [false, true]) {
    const wire = new Wire();
    wire.signedOut = signedOut;
    wire.held.add("POST /api/session");
    const host = new Host({ tabs: tab(), keep: wire.keep, fetch: wire.fetch, silence: 40, wait: () => new Promise((done) => setImmediate(done)) });
    const opened = host.open("code");
    await settle();
    assert.equal(wire.posts().length, 1);
    assert.equal(host.status().phase.kind, signedOut ? "signed_out" : "signed_in");
    t.mock.timers.tick(40);
    assert.equal((await opened).kind, signedOut ? "unknown" : "done");
    const { phase } = host.status();
    if (phase.kind === "signed_out") assert.match(phase.problem ?? "", /^Orchard did not answer\./);
    else assert.equal(phase.kind, "signed_in");
    void host.signIn("next");
    await settle();
    assert.equal(wire.posts().length, 2, "the next code goes out");
  }
});

test("signs of life make the first load wait no longer for an answer", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { wire, host } = await halfLoaded({ silence: 40 });
  for (const ms of [15, 15, 9]) {
    t.mock.timers.tick(ms);
    wire.streams[0]!.send("event: ping\ndata: {}\n\n");
    await settle();
  }
  assert.equal(host.status().failedAt, undefined);
  t.mock.timers.tick(1);
  await settle();
  assert.ok(host.status().failedAt);
});

test("a stream of an earlier try changes nothing for the next one, also if it stays open", async () => {
  const { wire } = await halfLoaded({ deaf: true });
  wire.reads()[0]!.drop();
  await settle();
  assert.equal(wire.streams.length, 2);
  const before = wire.reads().length;
  wire.streams[0]!.send('id: 6\ndata: {"tasks":[],"projects":[]}\n\n');
  await settle();
  assert.equal(wire.reads().length, before);
  wire.streams[1]!.drop();
  await settle();
  assert.equal(wire.streams.length, 3);
  assert.equal(wire.streams[2]!.cursor, undefined);
});

test("a change that never gets an answer becomes unknown", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { wire, host } = await open({ silence: 40 });
  wire.held.add("POST /api/act");
  const change = host.change("/api/act", {});
  for (let i = 0; i < 4; i++) {
    assert.equal(host.isBusy("/api/act"), true);
    wire.streams[0]!.send(": hello\n\n");
    await settle();
    t.mock.timers.tick(10);
  }
  assert.deepEqual(await change, { kind: "unknown" });
  assert.equal(host.isBusy("/api/act"), false);
  assert.equal(host.isUnsure("/api/act"), true);
});

test("a change that asks GitHub may take longer, and says nothing about the Host", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const path of ["/api/tasks/t/pull-request", "/api/tasks/t/pull-request/finish"]) {
    const { wire, host } = await open({ silence: 40, patience: 100 });
    wire.held.add(`POST ${path}`);
    const wait = async (rounds: number) => {
      for (let i = 0; i < rounds; i++) {
        wire.streams[0]!.send(": hello\n\n");
        await settle();
        t.mock.timers.tick(10);
      }
    };
    const late = host.change(path, {});
    await wait(9);
    wire.posts()[0]!.answer(200, { n: 2 });
    assert.deepEqual(await late, { kind: "done", value: { n: 2 } });
    const never = host.change(path, {});
    await wait(10);
    assert.deepEqual(await never, { kind: "unknown" });
    assert.equal(host.isUnsure(path), true);
    assert.equal(host.status().online, true);
    assert.equal(wire.streams.length, 1);
  }
});

test("a change that copies a repository may take longer still", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { wire, host } = await open({ silence: 40, patience: 60, copying: 100 });
  wire.held.add("POST /api/act");
  const late = host.change("/api/act", {}, undefined, undefined, true);
  for (let i = 0; i < 9; i++) {
    wire.streams[0]!.send(": hello\n\n");
    await settle();
    t.mock.timers.tick(10);
  }
  wire.posts()[0]!.answer(200, { n: 2 });
  assert.deepEqual(await late, { kind: "done", value: { n: 2 } });
  assert.equal(host.status().online, true);
});

for (const how of ["drop", "close"] as const) {
  test(`offline starts at once when the stream ends (${how}) and lasts until everything is loaded`, async () => {
    const { wire, host } = await open();
    host.watch(THING);
    await settle();
    wire.held.add(`GET ${THING}`);
    wire.thing = 5;
    const before = wire.reads().length;
    wire.streams[0]![how]();
    await new Promise((done) => setTimeout(done, 0));
    assert.equal(host.status().online, false);
    await settle();
    await settle();
    assert.equal(wire.streams.length, 2, "the stream is back");
    assert.equal(host.status().online, false, "but what is on screen is not");
    assert.deepEqual(await host.change("/api/act", {}), { kind: "ignored" });
    wire.held.clear();
    for (const call of wire.reads().slice(before)) call.answer(200, { n: 5 });
    await settle();
    await settle();
    assert.equal(host.status().online, true);
    assert.deepEqual(host.peek(THING).value, { n: 5 });
  });
}

test("a new session behind this one's back takes nothing over", async () => {
  const { wire, host } = await open();
  host.watch(THING);
  host.setDraft("note", "private");
  await settle();
  const first = host.status().phase;
  elsewhere(wire);
  wire.streams[0]!.drop();
  await settle();
  await settle();
  const second = host.status().phase;
  assert.ok(first.kind === "signed_in" && second.kind === "signed_in" && first.session !== second.session);
  assert.equal(host.draft("note"), "private", "it is the same owner");
  assert.equal(host.peek(THING).value, undefined);
  assert.equal(wire.streams.at(-1)!.cursor, undefined, "it starts from the beginning");
  await host.change("/api/act", {});
  assert.equal(wire.posts().at(-1)!.headers["x-orchard-page-key"], "another");
});

for (const how of ["signs in here", "signs in in another tab", "is signed in before this page hears"] as const) {
  test(`when the session ended by itself and the owner ${how}, the page is loaded again, once`, async () => {
    const tabs = tab();
    let renewed = 0;
    const { wire, host } = await open({ tabs, renew: () => void renewed++ });
    assert.equal(renewed, 0, "a page that was just loaded is new");
    if (how !== "is signed in before this page hears") {
      wire.signedOut = true;
      wire.streams[0]!.drop();
      await settle();
      await settle();
      assert.equal(host.status().phase.kind, "signed_out");
    }
    wire.signedOut = false;
    if (how === "signs in here") wire.key = "another";
    else elsewhere(wire);
    if (how === "signs in here") await host.signIn("code");
    else if (how === "signs in in another tab") tabs.onmessage!({ data: "began" } as MessageEvent);
    else wire.streams[0]!.drop();
    await settle();
    await settle();
    assert.equal(renewed, 1);
  });
}

/**
 * A tab beside another one in which the owner signs in. `key` lets it read the key of the session that the Host knows, and `news`
 * is what the other one says. Either can come first.
 */
function beside(kept?: string, wait = () => new Promise<void>((done) => setImmediate(done))) {
  const wire = new Wire(), tabs = tab();
  const said: unknown[] = [];
  let renewed = 0, hears = () => {};
  tabs.postMessage = (data) => said.push(data);
  wire.keep = { ...inMemory(kept), follow: (comes) => { hears = comes; } };
  const host = new Host({ keep: wire.keep, fetch: wire.fetch, tabs, renew: () => void renewed++, wait });
  /** That it can read a key now, whichever that is. */
  const tells = async () => { hears(); await settle(); };
  const key = () => { wire.keep.write(wire.key); return tells(); };
  const news = async (data = "began") => { tabs.onmessage!({ data } as MessageEvent); await settle(); };
  /** Holds back the answers to who is signed in, and gives the one to the last question. */
  const holds = (what = "GET /api/session") => {
    wire.held.add(what);
    return async (body: unknown) => {
      wire.held.clear();
      wire.calls.filter(({ method, path }) => `${method} ${path}` === what).at(-1)!.answer(200, body);
      await settle();
      await settle();
    };
  };
  return { wire, host, key, tells, news, holds, said, renewed: () => renewed, kind: () => host.status().phase.kind };
}

for (const order of ["the news, then the key", "the key, then the news"] as const) {
  test(`a signed-out page comes back when the owner signs in in another tab: ${order}`, async () => {
    const { host, key, news, renewed, kind } = beside();
    await host.open();
    assert.equal(kind(), "signed_out");
    await (order === "the news, then the key" ? news : key)();
    assert.deepEqual([kind(), renewed()], ["signed_out", 0], "it needs both");
    await (order === "the news, then the key" ? key : news)();
    assert.equal(renewed(), 1);
  });
}

test("a page that still asks who is signed in hears of a sign-in in another tab, and asks once more", async () => {
  const { wire, host, key, news, holds, renewed, kind } = beside();
  const answer = holds();
  void host.open();
  await settle();
  await news();
  await key();
  assert.equal(wire.calls.length, 1, "of two questions the older answer could sign out again");
  await answer({ signedIn: false });
  assert.deepEqual([kind(), renewed()], ["signed_in", 0], "a page that was just loaded is new");
  assert.equal(wire.calls.at(-1)!.headers["x-orchard-page-key"], "token");
});

for (const late of ["before the answer", "after it"] as const) {
  test(`a page that still asks with the key of a session that ended goes on with the one that began meanwhile, its key ${late}`, async () => {
    const { wire, host, key, news, holds, renewed, kind } = beside("old");
    const answer = holds();
    void host.open();
    await settle();
    await news();
    if (late === "before the answer") await key();
    await answer({ signedIn: true, owner: "Drew" });
    if (late === "after it") {
      assert.equal(kind(), "signed_out", "that answer was from before the news");
      await key();
    }
    assert.deepEqual([kind(), renewed()], late === "after it" ? ["signed_out", 1] : ["signed_in", 0]);
    assert.equal(wire.calls.at(-1)!.headers["x-orchard-page-key"], "token");
  });
}

test("a page that waits for a Host that is away does not begin to ask a second time beside that", async () => {
  let goesOn = () => {};
  const { wire, host, key, news, renewed, kind } = beside(undefined, () => new Promise((done) => { goesOn = done; }));
  wire.up = false;
  void host.open();
  await settle();
  assert.equal(kind(), "unreachable");
  wire.up = true;
  await news();
  await key();
  assert.equal(wire.calls.length, 0);
  goesOn();
  await settle();
  assert.deepEqual([wire.calls.length, renewed()], [1, 1]);
});

for (const late of ["before the answer", "after it"] as const) {
  test(`a page that asks with its old key comes back once it can read the new one, ${late}`, async () => {
    const { wire, host, key, news, holds, renewed, kind } = beside("token");
    await host.open();
    await settle();
    wire.key = "another";
    const answer = holds();
    await news();
    await settle();
    assert.equal(wire.calls.at(-1)!.headers["x-orchard-page-key"], "token");
    if (late === "before the answer") await key();
    await answer({ signedIn: false });
    if (late === "after it") {
      assert.equal(kind(), "signed_out");
      await key();
    }
    assert.equal(renewed(), 1);
    assert.equal(wire.keep.read(), "another");
  });
}

for (const how of ["once the news is there", "while it asks with its old key", "as its line comes back"] as const) {
  test(`a page that finds the new session ${how} keeps its key when it hears late that the old one ended`, async () => {
    const { wire, host, key, news, holds, renewed, kind } = beside("token");
    await host.open();
    await settle();
    host.setDraft("note", "half a sen");
    wire.key = "another";
    if (how === "while it asks with its old key") {
      const answer = holds();
      wire.streams[0]!.drop();
      await settle();
      await key();
      await answer({ signedIn: false });
    } else {
      if (how === "as its line comes back") wire.keep.write("another");
      wire.streams[0]!.drop();
      await settle();
      await settle();
      if (how === "once the news is there") await key();
    }
    assert.equal(kind(), how === "once the news is there" ? "signed_out" : "signed_in");
    await news("ended");
    assert.deepEqual([kind(), host.draft("note"), wire.keep.read()], ["signed_out", undefined, "another"]);
    await news();
    assert.equal(renewed(), 1);
  });
}

for (const how of ["it ended again", "this page went into it", "this page was in it already"] as const) {
  test(`the news of a session counts for no later key if ${how}`, async () => {
    const { wire, host, key, news, renewed, kind } = beside(how === "it ended again" ? undefined : "token");
    await host.open();
    await settle();
    if (how === "it ended again") {
      await news();
      await news("ended");
    } else {
      host.setDraft("note", "so that the page is not loaded again");
      if (how === "this page went into it") elsewhere(wire);
      await news();
      await settle();
      assert.equal(kind(), "signed_in");
      wire.key = "a third";
      wire.streams.at(-1)!.drop();
      await settle();
      await settle();
    }
    assert.equal(kind(), "signed_out");
    await key();
    assert.deepEqual([kind(), renewed()], ["signed_out", 0], "an \"ended\" can still be on its way here");
  });
}

test("a page that is signed in goes on as it is when another tab keeps a key, and looks once whose session it is after the news", async () => {
  const { wire, host, key, news, renewed } = beside("token");
  await host.open();
  await settle();
  const { phase } = host.status(), asked = wire.calls.length;
  assert.equal(phase.kind, "signed_in");
  await key();
  assert.deepEqual([host.status().phase, wire.calls.length, renewed()], [phase, asked, 0]);
  await news();
  assert.deepEqual([host.status().phase, wire.calls.length, renewed()], [phase, asked + 1, 0]);
});

test("a code that is on its way is not cut off by a sign-in in another tab, and nobody forgets it", async () => {
  const { wire, host, news, holds } = beside("token");
  const answer = holds();
  void host.open("code");
  await settle();
  await news();
  await answer({ signedIn: true, owner: "Drew" });
  assert.equal(wire.posts().length, 1, "it asked once more and still used the code up");
  const other = beside("token"), used = other.holds("POST /api/session");
  void other.host.open("code");
  await settle();
  await other.news();
  assert.equal(other.wire.calls.length, 3, "signed in already, it asks once whose session this is");
  await used({ signedIn: true, owner: "Drew" });
  assert.equal(other.wire.calls.filter(({ method, path }) => method === "GET" && path === "/api/session").length, 2);
  assert.equal(other.kind(), "signed_in");
  assert.equal(other.wire.posts().length, 1, "a code works once, and the Host counts every other time as a wrong one");
});

test("the session that a link began is the one of this page, also if another tab signed in meanwhile", async () => {
  const { wire, host, news, holds, kind } = beside("token");
  const used = holds("POST /api/session");
  void host.open("code");
  await settle();
  await news();
  wire.key = "own";
  await used({ signedIn: true, owner: "Drew", pageKey: "own" });
  assert.deepEqual([kind(), wire.keep.read(), wire.posts().length], ["signed_in", "own", 1], "a code works once");
});

test("a link that begins a session tells the other tabs, and one that begins none does not", async () => {
  const { wire, host, said } = beside("token");
  await host.open("code");
  await host.signIn("code");
  assert.deepEqual(said, []);
  wire.key = "another";
  await host.signIn("code");
  assert.deepEqual(said, ["began"]);
});

test("why this page is signed out goes on standing there while it finds no new session", async () => {
  const { wire, host, news } = beside("token");
  await host.open();
  await settle();
  wire.signedOut = true;
  wire.streams[0]!.drop();
  await settle();
  await settle();
  assert.deepEqual(host.status().phase, { kind: "signed_out", ended: "itself" });
  await news();
  assert.deepEqual(host.status().phase, { kind: "signed_out", ended: "itself" });
});

test("the page waits with loading again while the owner is writing, and says so", async () => {
  let renewed = 0;
  const { wire, host } = await open({ renew: () => void renewed++ });
  assert.equal(host.status().old, undefined);
  host.setDraft("note", "half a sen");
  elsewhere(wire);
  wire.streams[0]!.drop();
  await settle();
  await settle();
  assert.equal(renewed, 0);
  assert.equal(host.status().online, true);
  assert.equal(host.status().old, true);
  assert.equal(host.draft("note"), "half a sen");
});

/** What one browser keeps of the owner's words. */
function words(): Kept & { all: Map<string, unknown> } {
  const all = new Map<string, unknown>();
  return { all, read: () => new Map(all), write: (_, key, value) => { all.set(key, value); return true; }, drop: (_, key, was) => { if (all.get(key) === was) all.delete(key); }, clear: () => all.clear() };
}

test("words for a new task are there for the next page, so nothing waits for them", async () => {
  let renewed = 0;
  const kept = words();
  const { wire, host } = await open({ renew: () => void renewed++, words: kept });
  host.setDraft("new task", "Ring only by day");
  assert.equal(host.hasDrafts(), false);
  assert.equal(host.stillHas(), true);
  elsewhere(wire);
  wire.streams[0]!.drop();
  await settle();
  await settle();
  assert.equal(renewed, 1);
  const next = await open({ words: kept });
  assert.equal(next.host.draft("new task"), "Ring only by day");
  next.host.setDraft("new task", undefined);
  assert.equal(kept.all.size, 0);
});

test("other words are kept by the page alone, and it waits for them", async () => {
  const kept = words();
  const { host } = await open({ words: kept });
  host.setDraft("note", "half a sen");
  assert.equal(kept.all.size, 0);
  assert.equal(host.hasDrafts(), true);
});

test("words that the browser does not take count as ones that would be lost", async () => {
  const { host } = await open({ words: { ...words(), write: () => false } });
  host.setDraft("new task", "Ring only by day");
  assert.equal(host.hasDrafts(), true);
});

test("what the browser keeps by now is what another window wrote there, unless this page could not write its own", async () => {
  const kept = words();
  let full = false;
  const { host } = await open({ words: { ...kept, write: (whose, key, value) => !full && kept.write(whose, key, value) } });
  assert.equal(host.keptDraft("new task"), undefined);
  host.setDraft("new task", "Ring");
  kept.all.set("new task", "Fewer bells");
  assert.equal(host.draft("new task"), "Ring");
  assert.equal(host.keptDraft("new task"), "Fewer bells");
  kept.all.delete("new task");
  assert.equal(host.keptDraft("new task"), "Ring", "it is still here");
  host.setDraft("new task", "Ring");
  full = true;
  host.setDraft("new task", "Ring only by day");
  assert.equal(host.keptDraft("new task"), "Ring only by day", "what stands there is older");
  host.setDraft("note", "half a sen");
  assert.equal(host.keptDraft("note"), "half a sen");
});

test("signing out takes the kept words along", async () => {
  const kept = words();
  const { host } = await open({ words: kept });
  host.setDraft("new task", "Ring only by day");
  await host.signOut();
  assert.equal(kept.all.size, 0);
  assert.equal(host.draft("new task"), undefined);
});

test("what the owner began to answer is there after a reload of the tab, and nothing else is", async () => {
  const [kept, elsewhere] = [words(), words()];
  const { host } = await open({ words: elsewhere, answers: kept });
  host.setDraft("answer q-1", { about: "x", text: "At ten.", choice: -1 });
  assert.equal(host.hasDrafts(), false);
  host.setDraft("note", "half a sen");
  assert.equal(host.hasDrafts(), true);
  assert.deepEqual([...kept.all.keys()], ["answer q-1"]);
  assert.equal(elsewhere.all.size, 0, "another tab may answer it differently");

  const { host: next } = await open({ answers: kept });
  assert.deepEqual(next.draft("answer q-1"), { about: "x", text: "At ten.", choice: -1 });
  assert.equal(next.draft("note"), undefined);
  assert.equal(next.hasDrafts(), false);
  next.dropDraft("answer q-1", next.draft("answer q-1"));
  assert.equal(kept.all.size, 0, "what was sent does not come back");

  next.setDraft("answer q-2", { about: "x", text: "Private." });
  await next.signOut();
  assert.equal(kept.all.size, 0);
});

test("begun answers of this tab go when another tab signs out", async () => {
  const kept = words();
  const tabs = tab();
  const { host } = await open({ answers: kept, tabs });
  host.setDraft("answer q-1", { about: "x", text: "At ten." });
  assert.equal(kept.all.size, 1);
  tabs.onmessage!({ data: "ended" } as MessageEvent);
  assert.equal(kept.all.size, 0);
});

test("they also go if this tab does not know yet who is signed in, and a demo takes only its own", async () => {
  const [mine, tried] = [{ owner: "Drew", demo: false }, { owner: "Drew", demo: true }];
  const box = storage();
  const kept = keptIn(() => box);
  const tabs = tab();
  const ends = () => tabs.onmessage!({ data: "ended" } as MessageEvent);
  for (const whose of [mine, tried]) kept.write(whose, "answer q-1", { about: "x", text: "Private." });
  const host = new Host({ fetch: () => new Promise(() => {}), answers: kept, tabs });
  void host.open();
  ends();
  assert.deepEqual([kept.read(mine).size, kept.read(tried).size], [0, 0]);

  await open({ answers: kept, tabs });
  for (const whose of [mine, tried]) kept.write(whose, "answer q-1", { about: "x", text: "Private." });
  ends();
  assert.deepEqual([kept.read(mine).size, kept.read(tried).size], [0, 1]);
});

test("a browser that keeps no answers asks before the page is left", async () => {
  const { host } = await open({ answers: { ...words(), write: () => false } });
  host.setDraft("answer q-1", { about: "x", text: "At ten." });
  assert.equal(host.hasDrafts(), true);
});

test("signing out here ends the session in every tab", async () => {
  const wire = new Wire();
  const tabs = [tab(), tab()];
  tabs.forEach((tab, i) => (tab.postMessage = (data) => tabs[1 - i]!.onmessage?.({ data } as MessageEvent)));
  const hosts = tabs.map((tabs) => new Host({ keep: wire.keep, fetch: wire.fetch, wait: () => new Promise((done) => setImmediate(done)), tabs }));
  for (const host of hosts) await host.open();
  await settle();
  hosts[1]!.setDraft("note", "private");
  await hosts[0]!.signOut();
  assert.equal(hosts[1]!.status().phase.kind, "signed_out");
  assert.equal(hosts[1]!.hasDrafts(), false);
  wire.key = "another";
  wire.held.clear();
  await hosts[0]!.signIn("code");
  await settle();
  await settle();
  assert.equal(hosts[1]!.status().phase.kind, "signed_in");
  await hosts[1]!.change("/api/act", {});
  assert.equal(wire.posts().at(-1)!.headers["x-orchard-page-key"], "another");
});

test("every request carries the page's key, and no answer but the one to signing in gives it", async () => {
  const wire = new Wire();
  wire.keep.drop("token");
  const host = new Host({ keep: wire.keep, fetch: wire.fetch, tabs: tab(), wait: () => new Promise((done) => setImmediate(done)) });
  await host.open();
  assert.equal(host.status().phase.kind, "signed_out", "the cookie alone signs nobody in");
  assert.equal(wire.calls[0]!.headers["x-orchard-page-key"], "", "it says that it knows about the key");
  await host.signIn("code");
  await settle();
  assert.equal(wire.keep.read(), "token");
  host.watch(THING);
  await host.change("/api/act", {});
  await settle();
  const after = wire.calls.slice(2);
  assert.ok(after.length >= 2 && after.every((call) => call.headers["x-orchard-page-key"] === "token"));
});

test("a page that loads again stays signed in, and signing out leaves no key", async () => {
  const { wire, host } = await open();
  await host.signOut();
  assert.equal(wire.keep.read(), undefined);
  assert.equal(host.status().phase.kind, "signed_out");
});

/** A page that is signed in and still loads something, with words of the owner in it. `comes` is how long it waits for the key of another tab. */
async function loading({ kept = words() as Kept, answers = words() as Kept, comes = Promise.resolve(), demo = false } = {}) {
  const told: unknown[] = [];
  const wire = new Wire(), tabs = tab();
  tabs.postMessage = (news) => void told.push(news);
  let hears = () => {};
  wire.keep = { ...wire.keep, follow: (key) => { hears = key; } };
  wire.held.add(`GET ${THING}`);
  const host = new Host({
    tabs, keep: wire.keep, words: kept, answers, wait: async (ms) => { await (ms === 1000 ? comes : undefined); await new Promise((done) => setImmediate(done)); },
    fetch: async (input, init) => {
      const answer = await wire.fetch(input, init);
      return demo && input === "/api/session" && init?.method === "GET" ? Response.json({ ...(await answer.json()) as object, demo }) : answer;
    },
  });
  await host.open();
  host.watch(THING);
  await settle();
  host.setDraft("new task", "Ring only by day");
  assert.deepEqual([host.status().phase.kind, host.status().online, host.isLeaving()], ["signed_in", false, false]);
  const isGone = (tells = ["ended"]) => assert.deepEqual([host.status().phase, wire.keep.read(), kept.read({ owner: "Drew", demo }).size, host.draft("new task"), told], [{ kind: "signed_out" }, undefined, 0, undefined, tells]);
  const news = (data: "began" | "ended") => tabs.onmessage!({ data } as MessageEvent);
  const asked = () => wire.calls.filter((one) => one.method === "DELETE");
  return { wire, host, isGone, news, asked, keys: () => asked().map((one) => one.headers["x-orchard-page-key"]), hears: () => hears() };
}
const OVER = { error: "signed_out", message: "Bye" };

test("signing out counts while the page still loads", async () => {
  const { host, isGone } = await loading();
  assert.deepEqual(await host.signOut(), { kind: "done", value: undefined });
  isGone();
});

test("signing out is the owner's own, also if what was loading hears of it first", async () => {
  const { wire, host, isGone, asked } = await loading();
  wire.held.add("DELETE /api/session");
  const out = host.signOut();
  wire.reads()[0]!.answer(401, OVER);
  await settle();
  assert.equal(host.status().phase.kind, "signed_in", "ending here would take the request back");
  asked()[0]!.answer(401, OVER);
  assert.deepEqual(await out, { kind: "done", value: undefined });
  isGone();
});

test("a page that heard that its session ended says so if Orchard refuses to sign out", async () => {
  const { wire, host, asked } = await loading();
  wire.held.add("DELETE /api/session");
  const out = host.signOut();
  wire.reads()[0]!.answer(401, OVER);
  await settle();
  asked()[0]!.answer(403, { error: "failed", message: "Not from here." });
  assert.equal((await out).kind, "refused");
  await settle();
  assert.deepEqual(host.status().phase, { kind: "signed_out", ended: "itself" });
});

test("what was still going out is known no more once the owner signed out", async () => {
  const { wire, host } = await open();
  wire.held.add("POST /api/act");
  const body = { note: "for this session" };
  const tap = host.change("/api/act", body);
  assert.equal(host.tappedAt("/api/act"), body);
  assert.deepEqual(await host.signOut(), { kind: "done", value: undefined });
  assert.deepEqual(await tap, { kind: "ignored" });
  assert.equal(host.tappedAt("/api/act"), undefined);
});

test("a page that signs out while another tab does is out, and the next session can be signed out of", async () => {
  const { wire, host, news, asked } = await loading();
  wire.held.add("DELETE /api/session");
  const out = host.signOut();
  assert.equal(host.isLeaving(), true);
  news("ended");
  assert.deepEqual(await out, { kind: "done", value: undefined });
  assert.deepEqual([host.status().phase, host.isLeaving()], [{ kind: "signed_out", ended: "elsewhere" }, false]);
  wire.held.clear();
  wire.key = "another";
  await host.signIn("code");
  assert.deepEqual(await host.signOut(), { kind: "done", value: undefined });
  assert.equal(asked().length, 2);
});

test("signing out ends the session that another tab began before", async () => {
  const { wire, host, isGone, keys } = await loading();
  elsewhere(wire);
  assert.deepEqual(await host.signOut(), { kind: "done", value: undefined });
  assert.deepEqual(keys(), ["another"]);
  isGone();
});

for (const [said, status] of [["signed it out", 200], ["knew it no more", 401]] as const) for (const order of ["the key", "both", "the news, then the key"] as const) {
  test(`signing out also ends the session that another tab begins meanwhile, if Orchard ${said} and this page hears ${order}`, async () => {
    const { wire, host, isGone, news, asked, keys, hears } = await loading({ comes: new Promise(() => {}) });
    wire.held.add("DELETE /api/session");
    const out = host.signOut();
    wire.key = "another";
    if (order !== "the news, then the key") wire.keep.write("another");
    if (order !== "the key") news("began");
    wire.held.clear();
    asked()[0]!.answer(status, OVER);
    await settle();
    if (order === "the news, then the key") {
      assert.deepEqual([host.status().phase.kind, host.isLeaving(), keys()], ["signed_in", true, ["token"]], "it does not say yet that the owner is out");
      wire.keep.write("another");
      hears();
    }
    assert.deepEqual(await out, { kind: "done", value: undefined });
    assert.deepEqual(keys(), ["token", "another"]);
    isGone();
  });
}

test("signing out waits only a moment for the key of a session that no other page can read either", async () => {
  const { wire, host, isGone, news, asked } = await loading();
  wire.held.add("DELETE /api/session");
  const out = host.signOut();
  news("began");
  asked()[0]!.answer(200);
  assert.deepEqual(await out, { kind: "done", value: undefined });
  isGone();
});

test("a page that waits for that key and hears that the other tab signed out says nothing more", async () => {
  let comes = () => {};
  const { wire, host, news, asked } = await loading({ comes: new Promise((done) => { comes = done; }) });
  const said = [] as string[];
  wire.held.add("DELETE /api/session");
  const out = host.signOut();
  news("began");
  asked()[0]!.answer(200);
  await settle();
  news("ended");
  host.subscribe(() => said.push(host.status().phase.kind));
  comes();
  assert.deepEqual(await out, { kind: "done", value: undefined });
  assert.deepEqual([host.status().phase, said], [{ kind: "signed_out", ended: "elsewhere" }, []]);
});

test("signing out waits for no key if the news was about the one that it went out with", async () => {
  const { wire, host, isGone, news, keys } = await loading({ comes: new Promise(() => {}) });
  elsewhere(wire);
  news("began");
  assert.deepEqual(await host.signOut(), { kind: "done", value: undefined });
  assert.deepEqual(keys(), ["another"]);
  isGone();
});

test("signing out goes out again with the page's own key if the kept one opens nothing", async () => {
  const { wire, host, isGone, keys } = await loading();
  wire.keep.write("another");
  assert.deepEqual(await host.signOut(), { kind: "done", value: undefined });
  assert.deepEqual(keys(), ["another", "token"]);
  wire.keep.drop("another"); // The one that opened nothing.
  isGone();
});

test("a page whose line comes back into a newer session does not take back that the owner signs out", async () => {
  const { wire, host, isGone, asked } = await loading();
  elsewhere(wire);
  wire.held.add("DELETE /api/session");
  const out = host.signOut();
  wire.streams[0]!.drop();
  await settle();
  await settle();
  assert.equal(wire.calls.at(-1)!.path, "/api/session");
  asked()[0]!.answer(200);
  assert.deepEqual(await out, { kind: "done", value: undefined });
  await settle();
  isGone();
});

test("whoever signs out of a real session on the page of a demo leaves no words of either", async () => {
  const kept = keptIn(() => all), all = storage(), answers = keptIn(() => begun), begun = storage(), real = { owner: "Drew", demo: false };
  const { wire, host, isGone } = await loading({ kept, answers, demo: true });
  kept.write(real, "new task", "What the owner really wants");
  answers.write(real, "answer 1", "What the worker asked");
  elsewhere(wire);
  assert.deepEqual(await host.signOut(), { kind: "done", value: undefined });
  isGone();
  assert.deepEqual([kept.read(real).size, answers.read(real).size], [0, 0]);
});

test("whoever signs out of a demo leaves the words of the real one", async () => {
  const kept = keptIn(() => all), all = storage(), real = { owner: "Drew", demo: false };
  const { host } = await loading({ kept, demo: true });
  kept.write(real, "new task", "What the owner really wants");
  await host.signOut();
  assert.equal(kept.read(real).size, 1);
});

test("signing out says that Orchard did not answer or why it refused, and the next tap goes out again", async () => {
  const { wire, host, isGone, asked } = await loading();
  wire.held.add("DELETE /api/session");
  const refused = host.signOut();
  assert.deepEqual(await host.signOut(), { kind: "ignored" }, "a double tap sends one request");
  asked()[0]!.answer(503, { error: "failed", message: "Not now." });
  assert.deepEqual(await refused, { kind: "refused", refusal: { error: "failed", message: "Not now." } });
  const lost = host.signOut();
  asked()[1]!.drop();
  assert.deepEqual(await lost, { kind: "unknown" });
  assert.equal(host.status().phase.kind, "signed_in");
  assert.equal(host.draft("new task"), "Ring only by day");
  wire.held.delete("DELETE /api/session");
  await host.signOut();
  isGone();
  assert.equal(asked().length, 3);
});

test("a page that never heard the answer counts as signed out by the owner once it learns that the session is over", async () => {
  const { wire, host, isGone, asked } = await loading();
  wire.held.add("DELETE /api/session");
  const lost = host.signOut();
  wire.signedOut = true;
  asked()[0]!.drop();
  assert.deepEqual(await lost, { kind: "unknown" });
  await settle();
  await settle();
  isGone(["forgot"]);
});

test("what a page asked before it lost the answer to signing out does not say that the session is still there", async () => {
  const { wire, host, isGone, asked } = await loading();
  wire.held.add("GET /api/session");
  wire.streams[0]!.drop();
  await settle();
  await settle();
  const before = wire.calls.at(-1)!;
  assert.deepEqual([before.method, before.path], ["GET", "/api/session"]);
  wire.held.clear();
  wire.held.add("DELETE /api/session");
  const lost = host.signOut();
  before.answer(200, { signedIn: true, owner: "Drew" });
  await settle();
  wire.signedOut = true;
  asked()[0]!.drop();
  assert.deepEqual(await lost, { kind: "unknown" });
  await settle();
  await settle();
  isGone(["forgot"]);
});

test("a lost answer to signing out says nothing about the next session", async () => {
  const { wire, host, news, asked } = await loading();
  wire.held.add("DELETE /api/session");
  const lost = host.signOut();
  asked()[0]!.drop();
  await lost;
  news("ended");
  wire.key = "another";
  await host.signIn("code");
  await settle();
  host.setDraft("note", "half a sen");
  wire.keep.drop("another");
  wire.signedOut = true;
  wire.streams.at(-1)!.drop();
  await settle();
  await settle();
  assert.deepEqual([host.status().phase, host.draft("note")], [{ kind: "signed_out", ended: "itself" }, "half a sen"]);
});

test("a lost answer to signing out of a newer session is not confirmed by the end of the page's own", async () => {
  const { wire, host, asked } = await loading();
  elsewhere(wire);
  wire.held.add("DELETE /api/session");
  const lost = host.signOut();
  wire.reads()[0]!.answer(401, OVER);
  await settle();
  asked()[0]!.drop();
  assert.deepEqual(await lost, { kind: "unknown" });
  await settle();
  await settle();
  assert.deepEqual([host.status().phase.kind, wire.keep.read(), host.draft("new task")], ["signed_in", "another", "Ring only by day"]);
  // It is this page's own session now. When that ends some day, it was not that tap.
  wire.signedOut = true;
  wire.streams.at(-1)!.drop();
  await settle();
  await settle();
  assert.deepEqual([host.status().phase, host.draft("new task")], [{ kind: "signed_out", ended: "itself" }, "Ring only by day"]);
});

test("a lost answer to signing out of a newer session is confirmed by the end of that one", async () => {
  const { wire, host, isGone, asked } = await loading();
  elsewhere(wire);
  wire.held.add("DELETE /api/session");
  const lost = host.signOut();
  wire.signedOut = true;
  asked()[0]!.drop();
  assert.deepEqual(await lost, { kind: "unknown" });
  await settle();
  await settle();
  isGone(["forgot"]);
});

test("a lost answer to signing out confirms nothing once the owner signed in again in another tab", async () => {
  for (const first of ["the news", "the key"] as const) {
    const { wire, host, asked, news, hears } = await loading();
    wire.held.add("DELETE /api/session");
    if (first === "the key") wire.held.add("GET /api/session");
    const lost = host.signOut();
    asked()[0]!.drop();
    assert.deepEqual(await lost, { kind: "unknown" });
    wire.key = "another";
    if (first === "the news") news("began");
    else {
      wire.keep.write("another");
      wire.held.clear();
      await host.file(1); // Something of this page hears that its own session is over.
    }
    await settle();
    await settle();
    if (first === "the news") {
      assert.deepEqual(host.status().phase, { kind: "signed_out", ended: "itself" });
      wire.keep.write("another");
      hears();
      await settle();
    }
    assert.deepEqual([host.status().phase.kind, host.draft("new task"), wire.keep.read()], ["signed_in", "Ring only by day", "another"], first);
  }
});

for (const [how, news] of [["signed out and learned of it late", "forgot"], ["sent or cleared them", undefined]] as const) test(`words for something new that another tab took out of the browser, because the owner ${how}, ${news ? "stay in the tab that still has them" : "do not come back into the browser"}`, async () => {
  let renewed = 0;
  const kept = words(), tabs = tab();
  const { wire, host } = await open({ tabs, words: kept, answers: words(), renew: () => void renewed++ });
  host.setDraft("new task", "Ring only by day");
  host.setDraft("answer 1", "By night too");
  kept.clear({ demo: false });
  if (news) tabs.onmessage!({ data: news } as MessageEvent);
  wire.signedOut = true;
  wire.streams[0]!.drop();
  await settle();
  await settle();
  assert.deepEqual([host.status().phase, host.draft("new task")], [{ kind: "signed_out", ended: "itself" }, "Ring only by day"]);
  wire.signedOut = false;
  wire.key = "another";
  await host.signIn("code");
  assert.deepEqual([renewed, kept.all.size], [news ? 0 : 1, 0]);
  if (!news) return;
  assert.equal(host.draft("new task"), "Ring only by day", "the page waits with loading again");
  host.setDraft("new task", undefined);
  assert.equal(host.hasDrafts(), false, "a begun answer stands in its own tab and is still kept there");
});

test("a lost answer to signing out counts no more once the owner writes on", async () => {
  const { wire, host, asked } = await loading();
  wire.held.add("DELETE /api/session");
  wire.held.add("GET /api/session");
  const lost = host.signOut();
  asked()[0]!.drop();
  assert.deepEqual(await lost, { kind: "unknown" });
  host.setDraft("note", "half a sen");
  wire.signedOut = true;
  wire.held.clear();
  await settle();
  wire.calls.filter(({ method, path }) => method === "GET" && path === "/api/session").at(-1)!.answer(200, { signedIn: false });
  await settle();
  assert.deepEqual([host.status().phase, host.draft("note"), host.draft("new task")], [{ kind: "signed_out", ended: "itself" }, "half a sen", "Ring only by day"]);
});

test("a page that finds its session there after a lost answer keeps the words when that one ends by itself later", async () => {
  const { wire, host, asked } = await loading();
  wire.held.clear();
  wire.reads()[0]!.answer(200, { n: 1 });
  await settle();
  assert.equal(host.status().online, true);
  wire.held.add("DELETE /api/session");
  const lost = host.signOut();
  asked()[0]!.drop();
  await lost;
  assert.equal(host.status().online, false, "it looks first");
  await settle();
  await settle();
  assert.equal(host.status().online, true);
  wire.signedOut = true;
  wire.streams.at(-1)!.drop();
  await settle();
  await settle();
  assert.deepEqual([host.status().phase, host.draft("new task")], [{ kind: "signed_out", ended: "itself" }, "Ring only by day"]);
});

for (const how of ["stays silent", "begins to refuse and never ends"] as const) {
  test(`signing out has an end if the Host ${how}`, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const { wire, host } = await loading();
    wire.fetch = ((_: string, init: RequestInit) => new Promise((answer, reject) => {
      const gone = () => new DOMException("aborted", "AbortError");
      init.signal!.addEventListener("abort", () => reject(gone()));
      if (how === "begins to refuse and never ends") answer(new Response(new ReadableStream({ start: (body) => init.signal!.addEventListener("abort", () => body.error(gone())) }), { status: 403 }));
    })) as typeof fetch;
    const out = host.signOut();
    await settle();
    assert.equal(host.isLeaving(), true);
    t.mock.timers.tick(40_000);
    assert.equal((await out).kind, how === "stays silent" ? "unknown" : "refused");
    assert.equal(host.isLeaving(), false);
  });
}

/** A tab in which the key that another one kept comes late. What it drops meanwhile is gone in all of them, as in a browser. */
async function readsLate() {
  const here = beside("token"), { wire, host } = here;
  const { read, write, drop } = wire.keep;
  let seen: string | undefined;
  wire.keep.read = () => seen ?? read();
  wire.keep.drop = (key) => {
    if (key === undefined || key !== wire.keep.read()) return;
    seen = undefined;
    drop(read());
  };
  await host.open();
  await settle();
  /** Another tab signs in. From `comes` on this one reads its key too. */
  const signsIn = () => {
    write(wire.key = "another");
    seen = "token";
    return () => { seen = undefined; return here.tells(); };
  };
  return { ...here, signsIn };
}

for (const how of ["it heard of the end and of the sign-in", "it heard only of the sign-in", "it was refused before it heard anything"] as const) {
  test(`a tab that still reads the old key leaves the new one to the others: ${how}`, async () => {
    const { wire, news, signsIn, renewed, kind } = await readsLate();
    if (how === "it heard of the end and of the sign-in") await news("ended");
    const comes = signsIn();
    if (how === "it was refused before it heard anything") wire.streams[0]!.drop();
    else await news();
    await settle();
    await settle();
    if (how === "it was refused before it heard anything") await news();
    assert.equal(kind(), "signed_out");
    assert.equal(renewed(), 0);
    await comes();
    assert.equal(wire.keep.read(), "another");
    assert.equal(renewed(), 1);
  });
}

test("a key that no longer fits opens nothing, is asked with once, and the next one takes its place", async () => {
  const wire = new Wire();
  wire.key = "another";
  const host = new Host({ keep: wire.keep, fetch: wire.fetch, tabs: tab(), wait: () => new Promise((done) => setImmediate(done)) });
  await host.open();
  await settle();
  assert.equal(host.status().phase.kind, "signed_out");
  assert.equal(wire.calls.length, 1);
  await host.signIn("code");
  assert.equal(wire.keep.read(), "another");
  await settle();
  wire.streams[0]!.drop();
  wire.signedOut = true;
  await settle();
  await settle();
  assert.equal(host.status().phase.kind, "signed_out");
  assert.equal(wire.calls.filter(({ method, path }) => method === "GET" && path === "/api/session").length, 2, "it asks no second time with the same key");
});

test("a browser that stores nothing signs in once and does not load the page in a circle", async () => {
  let renewed = 0;
  const nothing = { read: () => undefined, write: () => {}, drop: () => {}, works: () => false, follow: () => {} };
  const wire = new Wire();
  const host = new Host({ keep: nothing, fetch: wire.fetch, tabs: tab(), renew: () => void renewed++, wait: () => new Promise((done) => setImmediate(done)) });
  await host.open();
  assert.equal(host.status().phase.kind, "signed_out");
  assert.equal(host.staysSignedIn(), false);
  await host.signIn("code");
  await settle();
  assert.equal(host.status().phase.kind, "signed_in");
  assert.equal(host.status().online, true);
  assert.equal(host.status().old, undefined);
  wire.streams[0]!.drop();
  await settle();
  await settle();
  assert.equal(host.status().phase.kind, "signed_in", "it goes on with the key it has");
  assert.equal(host.status().online, true);
  assert.equal(renewed, 0);
});

test("emptied storage takes nothing from an open page", async () => {
  const { wire, host } = await open();
  wire.keep.drop("token");
  wire.streams[0]!.drop();
  await settle();
  await settle();
  assert.equal(host.status().phase.kind, "signed_in");
  assert.equal(host.status().online, true);
});

test("a sent text is dropped only if nothing was written since", async () => {
  const { host } = await open();
  const sent = { text: "one" };
  host.setDraft("a", sent);
  host.dropDraft("a", sent);
  assert.equal(host.draft("a"), undefined);
  host.setDraft("a", { text: "one two" });
  host.dropDraft("a", sent);
  assert.deepEqual(host.draft("a"), { text: "one two" });
});

test("a link opened while signed in is used up, and the session goes on", async () => {
  const { host, wire } = await open();
  assert.equal(wire.posts().length, 0);
  await host.open("code");
  await settle();
  assert.deepEqual(wire.posts().map((c) => [c.path, c.body]), [["/api/session", { code: "code" }]]);
  assert.equal(host.status().phase.kind, "signed_in");
});

test("a link opened while signed in costs no session, also when the first request failed and the page loads again", async () => {
  const wire = new Wire();
  let renewed = 0;
  wire.up = false;
  // The tunnel is back at the second try.
  const host = new Host({ keep: wire.keep, fetch: wire.fetch, tabs: tab(), renew: () => void renewed++, wait: async () => { wire.up = true; } });
  await host.open("code");
  assert.deepEqual(wire.posts().map((call) => call.headers["x-orchard-page-key"]), ["token"], "with its key the Host leaves the session as it is");
  assert.equal(renewed, 1);
  assert.equal(wire.keep.read(), "token");
});

test("a link opened before the page knows that its session ended signs in", async () => {
  let renewed = 0;
  const { host, wire } = await open({ renew: () => void renewed++ });
  // Orchard started again, and the page still waits to ask.
  wire.key = "another";
  await host.signIn("code");
  assert.equal(wire.keep.read(), "another");
  assert.equal(renewed, 1);
});

test("a link that does not sign in says why", async () => {
  const wire = new Wire();
  wire.signedOut = true;
  wire.held.add("POST /api/session");
  const host = new Host({ keep: wire.keep, fetch: wire.fetch, tabs: tab(), wait: () => new Promise((done) => setImmediate(done)) });
  const problem = () => {
    const { phase } = host.status();
    return phase.kind === "signed_out" ? phase.problem : phase.kind;
  };
  let opening = host.open("used");
  await settle();
  assert.equal(problem(), undefined);
  wire.posts()[0]!.answer(401, { error: "signed_out", message: "This code does not work." });
  await opening;
  assert.equal(problem(), "This code does not work.");
  opening = host.open("lost");
  await settle();
  assert.equal(problem(), undefined, "a new try starts without the old words");
  wire.posts()[1]!.drop();
  await opening;
  assert.match(problem()!, /^Orchard did not answer/);
});

/** A page that is signed out, whose codes the test answers one by one. */
async function signedOut() {
  const { wire, host, kind, renewed, news } = beside();
  wire.held.add("POST /api/session");
  const codes = () => wire.posts().map(({ body }) => body!["code"]);
  const says = () => {
    const { phase } = host.status();
    return phase.kind === "signed_out" ? phase.problem : phase.kind;
  };
  const answers = async (nth: number, status: number, body?: unknown) => { wire.posts()[nth]!.answer(status, body); await settle(); };
  return { wire, host, kind, renewed, news, codes, says, answers };
}
const USED = { error: "forbidden", message: "That code does not work." };

test("a code that is opened while an earlier one is on its way goes out after it, and the page says only what became of the last one", async () => {
  const { wire, host, codes, says, answers } = await signedOut();
  await host.open();
  void host.signIn("first");
  void host.signIn("second");
  await settle();
  assert.deepEqual(codes(), ["first"], "each waits for the one before");
  const heard: unknown[] = [];
  host.subscribe(() => void heard.push(says()));
  await answers(0, 403, USED);
  assert.deepEqual([codes(), says()], [["first", "second"], undefined]);
  wire.posts()[1]!.drop();
  await settle();
  assert.match(says()!, /^Orchard did not answer/);
  assert.equal(heard.includes(USED.message), false, "the words about the first one never stood there");
});

test("a code that is opened while an earlier one signs in is used up before the page loads again", async () => {
  const { wire, host, codes, answers, renewed } = await signedOut();
  await host.open();
  void host.signIn("first");
  void host.signIn("second");
  await settle();
  await answers(0, 200, { signedIn: true, owner: "Drew", pageKey: "token" });
  assert.deepEqual([codes(), renewed(), wire.keep.read()], [["first", "second"], 0, "token"]);
  assert.equal(wire.posts()[1]!.headers["x-orchard-page-key"], "token", "so the Host begins no second session");
  await answers(1, 200, { signedIn: true, owner: "Drew" });
  assert.deepEqual([wire.keep.read(), renewed()], ["token", 1]);
});

test("a link that is opened twice while its code is on its way or waits goes out once", async () => {
  const { host, codes, answers } = await signedOut();
  await host.open();
  for (const code of ["first", "first", "second", "second"]) void host.signIn(code);
  await settle();
  await answers(0, 403, USED);
  await answers(1, 403, USED);
  assert.deepEqual(codes(), ["first", "second"]);
  void host.signIn("second");
  await settle();
  assert.deepEqual(codes(), ["first", "second", "second"], "after its answer the owner may try it again");
  await answers(2, 403, USED);
});

test("a session that another tab begins while a later code is used up stays", async () => {
  const { wire, host, codes, answers, news } = await signedOut();
  await host.open();
  void host.signIn("first");
  void host.signIn("second");
  await settle();
  await answers(0, 200, { signedIn: true, owner: "Drew", pageKey: "token" });
  assert.deepEqual(codes(), ["first", "second"]);
  wire.key = "another";
  wire.keep.write("another");
  await news();
  await answers(1, 200, { signedIn: true, owner: "Drew" });
  assert.equal(wire.keep.read(), "another");
});

test("another tab that signs in sends no code out of its turn", async () => {
  const { wire, host, kind, codes, answers, news } = await signedOut();
  await host.open();
  wire.held.add("GET /api/session");
  void host.signIn("first");
  await settle();
  wire.key = "another";
  wire.keep.write("another");
  await news();
  void host.signIn("second");
  await settle();
  assert.deepEqual(codes(), ["first"]);
  await answers(0, 403, USED);
  assert.deepEqual(codes(), ["first"], "the second waits until the page knows who is signed in");
  wire.calls.at(-1)!.answer(200, { signedIn: true, owner: "Drew" });
  await settle();
  assert.deepEqual([codes(), wire.posts()[1]!.headers["x-orchard-page-key"], kind()], [["first", "second"], "another", "signed_in"]);
});

test("a page that enters another tab's session loads again only once its own code has an answer", async () => {
  const { wire, host, renewed, answers, news } = await signedOut();
  await host.open();
  void host.signIn("first");
  await settle();
  wire.key = "another";
  wire.keep.write("another");
  await news();
  assert.deepEqual([host.status().phase.kind, renewed()], ["signed_in", 0]);
  await answers(0, 403, USED);
  assert.equal(renewed(), 1);
});

test("the words about a code go as soon as the next one is opened, also while the page asks who is signed in", async () => {
  const { wire, host, says, answers, news } = await signedOut();
  await host.open();
  void host.signIn("first");
  await settle();
  await answers(0, 403, USED);
  assert.equal(says(), USED.message);
  wire.held.add("GET /api/session");
  await news();
  void host.signIn("second");
  assert.equal(says(), undefined);
  wire.calls.at(-1)!.answer(200, { signedIn: false });
  await settle();
  await answers(1, 403, USED);
  assert.equal(says(), USED.message);
});

test("two links opened before the page knows that its session ended go out one after the other, and the page loads again after both", async () => {
  let renewed = 0;
  const { host, wire } = await open({ renew: () => void renewed++ });
  wire.key = "another";
  wire.held.add("POST /api/session");
  void host.signIn("first");
  void host.signIn("second");
  await settle();
  assert.equal(wire.posts().length, 1);
  wire.posts()[0]!.answer(200, { signedIn: true, owner: "Drew", pageKey: "another" });
  await settle();
  assert.deepEqual([wire.posts()[1]!.headers["x-orchard-page-key"], wire.keep.read(), renewed], ["another", "another", 0]);
  wire.posts()[1]!.answer(200, { signedIn: true, owner: "Drew" });
  await settle();
  assert.equal(renewed, 1);
});

test("a code on its way signs in although the page finds meanwhile that its session ended", async () => {
  const { host, wire } = await open();
  wire.held.add("POST /api/session");
  void host.signIn("code");
  wire.key = "another";
  wire.streams[0]!.drop();
  await settle();
  assert.equal(host.status().phase.kind, "signed_out");
  wire.posts()[0]!.answer(200, { signedIn: true, owner: "Drew", pageKey: "another" });
  await settle();
  assert.deepEqual([host.status().phase.kind, wire.keep.read()], ["signed_in", "another"]);
});

test("signing out takes back the codes that were opened before, and says nothing of them", async () => {
  const { host, wire } = await open();
  wire.held.add("POST /api/session");
  void host.signIn("first");
  void host.signIn("second");
  await settle();
  await host.signOut();
  wire.posts()[0]!.answer(200, { signedIn: true, owner: "Drew", pageKey: "another" });
  await settle();
  assert.deepEqual([host.status().phase, wire.posts().length, wire.keep.read()], [{ kind: "signed_out" }, 1, undefined]);
});

test("a link that is opened again while another one waits is the last one, and the page speaks of it", async () => {
  const { host, wire, codes, says, answers } = await signedOut();
  await host.open();
  for (const code of ["first", "second", "first"]) void host.signIn(code);
  await settle();
  wire.posts()[0]!.drop();
  await settle();
  await answers(1, 403, USED);
  assert.deepEqual(codes(), ["first", "second"]);
  assert.match(says()!, /^Orchard did not answer/);
  for (const code of ["third", "fourth", "fifth", "fourth"]) void host.signIn(code);
  await settle();
  for (const nth of [2, 3, 4]) await answers(nth, 403, USED);
  assert.deepEqual(codes().slice(2), ["third", "fifth", "fourth"]);
});

for (const why of ["Orchard did not answer the last code", "a change is on its way", "nobody knows whether a change happened"]) test(`a page that signed in does not load again after its codes while ${why}`, async () => {
  const { host, wire, renewed, answers } = await signedOut();
  await host.open();
  void host.signIn("first");
  void host.signIn("second");
  await settle();
  await answers(0, 200, { signedIn: true, owner: "Drew", pageKey: "token" });
  if (why.startsWith("Orchard")) wire.posts()[1]!.drop();
  else {
    wire.held.add("POST /api/act");
    void host.change("/api/act", {});
    await settle();
    if (why.startsWith("nobody")) wire.posts()[2]!.drop();
    await settle();
    wire.posts()[1]!.answer(200, { signedIn: true, owner: "Drew" });
  }
  await settle();
  const { phase, old } = host.status();
  assert.deepEqual([renewed(), phase.kind, old], [0, "signed_in", true], "it says that it is old");
  if (why.startsWith("nobody")) assert.equal(host.isUnsure("/api/act"), true);
  if (why.startsWith("a change")) wire.posts()[2]!.answer(200, {});
  await settle();
});

for (const lost of [false, true]) test(`a code that was opened before "Sign out" begins no session${lost ? ", also if the answer to that tap was lost" : ""}`, async () => {
  const { host, wire } = await open();
  wire.held.add("POST /api/session").add("DELETE /api/session");
  void host.signIn("code");
  await settle();
  const out = host.signOut();
  wire.key = "another";
  wire.posts()[0]!.answer(200, { signedIn: true, owner: "Drew", pageKey: "another" });
  await settle();
  assert.equal(host.isLeaving(), true, "the tap is not cut off");
  const tap = wire.calls.find(({ method }) => method === "DELETE")!;
  if (lost) tap.drop();
  else tap.answer(401, { error: "signed_out", message: "Bye" });
  wire.held.delete("DELETE /api/session");
  await out;
  await settle();
  await settle();
  assert.deepEqual([host.status().phase, wire.keep.read()], [{ kind: "signed_out" }, undefined]);
});

test("a link that is opened after the tap at \"Sign out\" goes out once that is done, and signs in", async () => {
  const { host, wire } = await open();
  wire.held.add("DELETE /api/session");
  const out = host.signOut();
  const signs = host.signIn("code");
  await settle();
  assert.equal(wire.posts().length, 0);
  wire.key = "another";
  wire.calls.find(({ method }) => method === "DELETE")!.answer(200, {});
  await out;
  await signs;
  await settle();
  assert.deepEqual([host.status().phase.kind, wire.keep.read(), wire.posts().length], ["signed_in", "another", 1]);
});

test("a link that is opened after the tap at \"Sign out\" signs in, also if the answer to that tap was lost", async () => {
  const { host, wire } = await open();
  wire.held.add("DELETE /api/session").add("POST /api/session");
  const out = host.signOut();
  void host.signIn("code");
  wire.key = "another";
  wire.calls.find(({ method }) => method === "DELETE")!.drop();
  await out;
  await settle();
  await settle();
  assert.deepEqual([host.status().phase.kind, wire.posts().length], ["signed_out", 1]);
  wire.posts()[0]!.answer(200, { signedIn: true, owner: "Drew", pageKey: "another" });
  await settle();
  assert.deepEqual([host.status().phase.kind, wire.keep.read()], ["signed_in", "another"]);
});

for (const began of [true, false]) test(`the same link opened before and after the tap at "Sign out" ${began ? "signs in" : "says that it did not work, if Orchard took it before the tap"}`, async () => {
  const { host, wire } = await open();
  wire.held.add("DELETE /api/session").add("POST /api/session");
  void host.signIn("code");
  const out = host.signOut();
  void host.signIn("code");
  await settle();
  wire.key = "another";
  wire.calls.find(({ method }) => method === "DELETE")!.answer(200, {});
  await out;
  wire.posts()[0]!.answer(200, { signedIn: true, owner: "Drew", ...(began && { pageKey: "another" }) });
  await settle();
  const { phase } = host.status();
  assert.equal(phase.kind === "signed_out" ? phase.problem : phase.kind, began ? "signed_in" : "That code did not work.");
  assert.equal(wire.posts().length, 1);
});

test("after signing out the page speaks of no code from before", async () => {
  const { host, wire } = await open();
  wire.held.add("POST /api/session");
  for (const code of ["first", "second", "first"]) void host.signIn(code);
  await settle();
  wire.posts()[0]!.drop();
  await settle();
  assert.equal(wire.posts().length, 2);
  await host.signOut();
  await settle();
  assert.deepEqual(host.status().phase, { kind: "signed_out" });
});

for (const away of [false, true]) test(`a code that is opened while the page ${away ? "cannot reach Orchard" : "still asks who is signed in"} goes out after the one it was loaded with`, async () => {
  const { wire, host, kind, codes, says, answers } = await signedOut();
  wire.up = !away;
  wire.held.add("GET /api/session");
  void host.open("first");
  await settle();
  void host.signIn("second");
  await settle();
  assert.deepEqual([kind(), codes()], [away ? "unreachable" : "opening", []]);
  wire.held.delete("GET /api/session");
  if (away) wire.up = true;
  else wire.calls[0]!.answer(200, { signedIn: false });
  await settle();
  await settle();
  await answers(0, 403, USED);
  assert.deepEqual([codes(), says()], [["first", "second"], undefined]);
  await answers(1, 200, { signedIn: true, owner: "Drew", pageKey: "token" });
  assert.equal(wire.keep.read(), "token");
});

test("the time is the Host's, and nobody knows it while the Host may be gone", async () => {
  const at = Date.parse("2026-12-23T12:00:00Z");
  // This device is two hours ahead.
  let here = at + 2 * 3600_000;
  const { wire, host } = await open({ now: () => new Date(here) });
  assert.equal(host.time(), undefined, "this Host has not said its time");
  host.watch(THING);
  await settle();
  wire.date = new Date(at);
  host.again(THING);
  await settle();
  wire.streams[0]!.send("event: ping\ndata: {}\n\n");
  await settle();
  assert.equal(host.time(), at);
  here += 30_000;
  assert.equal(host.time(), at + 30_000);
  // The device slept. The page has not noticed yet that nothing came meanwhile.
  here += 3 * 3600_000;
  assert.equal(host.status().online, true);
  assert.equal(host.time(), undefined);
  wire.streams[0]!.send("event: ping\ndata: {}\n\n");
  await settle();
  assert.equal(host.time(), at + 30_000 + 3 * 3600_000);
});

test("an answer with a state that the page does not know counts as none, from a read and from a change, until the page knows it again", async () => {
  let renewed = 0;
  const { wire, host } = await open({ renew: () => void renewed++ });
  const task = "/api/tasks/t1" as Read<{ stage: string }>;
  const last = () => wire.calls.filter((call) => call.path === task).at(-1)!;
  wire.held.add(`GET ${task}`).add("POST /api/act");
  host.watch(task);
  last().answer(200, { stage: "open" });
  await settle();
  assert.deepEqual(host.peek(task), { value: { stage: "open" } });
  assert.equal(host.status().old, undefined);

  wire.streams[0]!.send('id: 1\nevent: changed\ndata: {}\n\n');
  await settle();
  last().answer(200, { stage: "unheard_of" });
  await settle();
  assert.equal(host.peek(task).value, undefined);
  assert.match(host.peek(task).refusal!.message, /^This page is out of date\./);
  assert.equal(host.status().old, true);
  assert.equal(host.status().online, true, "the Host is there");
  assert.equal(renewed, 0, "loading may not help, so it never happens in a circle");

  const change = host.change("/api/act", {}, task);
  await settle();
  wire.posts().at(-1)!.answer(200, { stage: "open" });
  await change;
  assert.deepEqual(host.peek(task), { value: { stage: "open" } });
  const another = host.change("/api/act", {}, task);
  await settle();
  wire.posts().at(-1)!.answer(200, { stage: "unheard_of" });
  assert.equal((await another).kind, "done", "what the owner sent has happened");
  assert.equal(host.peek(task).value, undefined);
});
