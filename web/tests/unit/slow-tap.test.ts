// Guards nothing
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { test } from "node:test";
import type { Page } from "@playwright/test";
import { tapsLikeAPerson, test as browser } from "../browser/orchard.ts";

function notices(count: () => Promise<number>) {
  return () => ({ or: () => ({ count }) });
}

test("a tap that hangs in the count afterwards reports even a silent page and keeps its failure", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.mock.method(browser, "info", () => ({ file: "private/path/optional.spec.ts", line: 239, project: { name: "desktop" }, repeatEachIndex: 13 }));
  const notes: string[] = [];
  t.mock.method(console, "warn", (note: string) => notes.push(note));
  const stuck = Promise.withResolvers<number>();
  let taps = 0, probes = 0, detached = 0;
  const profile = {
    samples: [1, 2, 2],
    nodes: [
      { hitCount: 1, callFrame: { url: "private/assets/index-abc.js", lineNumber: 2, columnNumber: 57 } },
      { hitCount: 2, callFrame: { url: "private/other.js", lineNumber: 0, columnNumber: 1 } },
    ],
  };
  class Button {
    page() { return page; }
    async click() { taps++; }
  }
  const page = {
    keyboard: {},
    locator: () => new Button(),
    getByText: notices(async () => taps === 2 ? stuck.promise : 0),
    evaluate: () => { probes++; return new Promise(() => {}); },
    context: () => ({
      on: () => {},
      browser: () => ({ newBrowserCDPSession: async () => { throw new Error("private"); } }),
      newCDPSession: async () => ({ send: async () => ({ profile }), detach: async () => { detached++; } }),
    }),
  } as unknown as Page;
  tapsLikeAPerson(page);
  await new Button().click();
  const second = new Button().click();
  await setImmediate();
  t.mock.timers.tick(4999);
  assert.equal(probes, 0);
  t.mock.timers.tick(1);
  await setImmediate();
  t.mock.timers.tick(500);
  await setImmediate();
  t.mock.timers.tick(1000);
  await setImmediate();
  assert.equal(probes, 2);
  assert.equal(detached, 1);
  assert.equal(notes.length, 2);
  assert.match(notes[0]!, /optional.spec.ts:239 .*count after click/);
  assert.match(notes[1]!, /page: no reply, frame: no reply, Chrome: failed/);
  assert.match(notes[1]!, /3 samples, busiest in the build: 1 at 3:58$/);
  assert.doesNotMatch(notes.join(" "), /private/);
  const failure = new Error("test ended");
  stuck.reject(failure);
  await assert.rejects(second, failure);
  assert.equal(taps, 2);
});

test("a stalled keyboard reports once on the right page without repeating or disclosing the key", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.mock.method(browser, "info", () => ({ file: "artifacts.spec.ts", line: 651, project: { name: "phone" }, repeatEachIndex: 0 }));
  const notes: string[] = [];
  t.mock.method(console, "warn", (note: string) => notes.push(note));
  const stuck = Promise.withResolvers<void>();
  const sent: unknown[][] = [];
  let opened: (page: Page) => void;
  const context = { on: (_: string, listen: typeof opened) => { opened = listen; } };
  class Field {
    page() { return other; }
    async press(key: string) { sent.push([key]); }
  }
  const page = { keyboard: {}, context: () => context, locator: () => new Field(), getByText: notices(async () => 0) } as unknown as Page;
  let probes = 0;
  const other = {
    ...page,
    evaluate: async () => { probes++; return "answered"; },
    keyboard: {
      async type(...args: unknown[]) {
        assert.equal(this, other.keyboard);
        sent.push(args);
        await stuck.promise;
      },
    },
  } as unknown as Page;
  tapsLikeAPerson(page);
  opened!(other);
  tapsLikeAPerson(other);
  await new Field().press("Enter");
  const typing = other.keyboard.type("private", { delay: 60 });
  t.mock.timers.tick(4999);
  assert.equal(notes.length, 0);
  t.mock.timers.tick(1);
  await setImmediate();
  assert.equal(probes, 2);
  assert.equal(notes.length, 2);
  assert.match(notes[0]!, /keyboard\.type/);
  assert.doesNotMatch(notes.join(" "), /private/);
  const failure = new Error("original timeout");
  stuck.reject(failure);
  await assert.rejects(typing, failure);
  assert.deepEqual(sent, [["Enter"], ["private", { delay: 60 }]]);
});
