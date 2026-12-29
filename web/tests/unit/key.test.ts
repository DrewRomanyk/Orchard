import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { inBrowser, inMemory, keepIn } from "../../src/api/key.ts";

const KEY = "a".repeat(64);

/** What a browser stores for this port, with room for so many characters. */
function storage(room = Infinity) {
  const kept = new Map<string, string>();
  const used = () => [...kept].reduce((sum, [name, value]) => sum + name.length + value.length, 0);
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (name: string) => kept.get(name) ?? null,
      removeItem: (name: string) => void kept.delete(name),
      setItem: (name: string, value: string) => {
        if (used() + name.length + value.length > room) throw new DOMException("full", "QuotaExceededError");
        kept.set(name, value);
      },
    },
  });
  return kept;
}

afterEach(() => { Reflect.deleteProperty(globalThis, "localStorage"); });

test("a tab drops its own key and never the newer one of another tab", () => {
  storage();
  inBrowser.write(KEY);
  inBrowser.write("newer");
  inBrowser.drop(KEY);
  inBrowser.drop(undefined);
  assert.equal(inBrowser.read(), "newer");
  inBrowser.drop("newer");
  assert.equal(inBrowser.read(), undefined);
});

test("storage works only if a whole key fits", () => {
  for (let room = 0; room < 120; room++) {
    storage(room);
    const works = inBrowser.works();
    inBrowser.write(KEY);
    if (works) assert.equal(inBrowser.read(), KEY, `room for ${room}`);
  }
  assert.equal(storage().size, 0);
  assert.equal(inBrowser.works(), true);
});

test("a browser that refuses to store anything stops nothing", () => {
  Object.defineProperty(globalThis, "localStorage", { configurable: true, get: () => { throw new DOMException("no", "SecurityError"); } });
  inBrowser.write(KEY);
  inBrowser.drop(KEY);
  assert.deepEqual([inBrowser.read(), inBrowser.works()], [undefined, false]);
});

test("which session began later is known in every page of the browser, and nobody is newer than one that nobody knows", () => {
  const kept = storage();
  const [one, two] = [keepIn(() => localStorage), keepIn(() => localStorage)];
  kept.set("orchard.page-key", "earlier");
  one.write("a");
  one.write("b");
  for (const page of [one, two]) {
    assert.deepEqual([page.isNewer("b", "a"), page.isNewer("a", "b"), page.isNewer("a", "a")], [true, false, false]);
    assert.equal(page.isNewer("a", "earlier"), true);
    assert.deepEqual([page.isNewer("b", "unknown"), page.isNewer("unknown", "a")], [false, false]);
  }
  for (let n = 0; n < 20; n++) one.write(`c${n}`);
  assert.equal(kept.get("orchard.sessions")!.split(" ").length, 8);
  assert.equal(inMemory().isNewer("b", "a"), false);
});

test("a page knows the order of its own sessions also if the browser had no room for them", () => {
  const kept = storage();
  kept.set("orchard.page-key", "a");
  const page = keepIn(() => ({ ...localStorage, getItem: (name) => localStorage.getItem(name), setItem: () => { throw new DOMException("full", "QuotaExceededError"); } }));
  page.read();
  page.write("b");
  assert.deepEqual([page.isNewer("b", "a"), page.isNewer("a", "b")], [true, false]);
});
