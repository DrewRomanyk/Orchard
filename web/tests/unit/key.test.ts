// Guards rights: the key of a session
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

test("a tab hears of a key that another one kept, and of nothing else", () => {
  let heard = 0, tells = (_: object) => {};
  Object.defineProperty(globalThis, "addEventListener", { configurable: true, value: (kind: string, does: typeof tells) => { if (kind === "storage") tells = does; } });
  try {
    inBrowser.follow(() => heard++);
    tells({ key: "orchard.page-key", newValue: null });
    tells({ key: "orchard.probe-key", newValue: KEY });
    tells({ key: null, newValue: null });
    assert.equal(heard, 0);
    tells({ key: "orchard.page-key", newValue: KEY });
    assert.equal(heard, 1);
  } finally {
    Reflect.deleteProperty(globalThis, "addEventListener");
  }
});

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

test("a key that does not fit leaves no older one behind", () => {
  storage(KEY.length + 20);
  inBrowser.write("old");
  inBrowser.write(KEY + "0123456789");
  assert.equal(inBrowser.read(), undefined);
});

test("a browser that refuses to store anything stops nothing", () => {
  Object.defineProperty(globalThis, "localStorage", { configurable: true, get: () => { throw new DOMException("no", "SecurityError"); } });
  inBrowser.write(KEY);
  inBrowser.drop(KEY);
  assert.deepEqual([inBrowser.read(), inBrowser.works()], [undefined, false]);
});
