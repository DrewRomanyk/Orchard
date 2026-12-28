import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { inBrowser } from "../../src/api/key.ts";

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

test("the wish to sign out is there for every page until one takes it back", () => {
  const kept = storage();
  inBrowser.leave(KEY);
  assert.equal(inBrowser.leaving(), KEY);
  inBrowser.leave(undefined);
  assert.equal(inBrowser.leaving(), undefined);
  assert.equal(kept.size, 0);
});

test("a browser that refuses to store anything stops nothing", () => {
  Object.defineProperty(globalThis, "localStorage", { configurable: true, get: () => { throw new DOMException("no", "SecurityError"); } });
  inBrowser.write(KEY);
  inBrowser.drop(KEY);
  inBrowser.leave(KEY);
  assert.deepEqual([inBrowser.read(), inBrowser.leaving(), inBrowser.works()], [undefined, undefined, false]);
});
