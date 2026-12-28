// Guards rights: somebody else reads nothing of what was kept
import assert from "node:assert/strict";
import { test } from "node:test";
import { keptIn } from "../../src/api/kept.ts";

/** As a browser's own, which several windows share. */
function storage(): Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length"> & { all: Map<string, string> } {
  const all = new Map<string, string>();
  return {
    all, getItem: (name) => all.get(name) ?? null, setItem: (name, value) => void all.set(name, value), removeItem: (name) => void all.delete(name),
    key: (i) => [...all.keys()][i] ?? null, get length() { return all.size; },
  };
}
const drew = { owner: "Drew", demo: false };

test("what was kept is read again, whatever it is", () => {
  const box = storage();
  const kept = keptIn(() => box);
  assert.equal(kept.write(drew, "new task", "Ring only by day"), true);
  kept.write(drew, "new task start", { name: "Bells" });
  assert.deepEqual([...keptIn(() => box).read(drew)], [["new task", "Ring only by day"], ["new task start", { name: "Bells" }]]);
});

test("somebody else reads nothing of it, and it is gone then", () => {
  const box = storage();
  const kept = keptIn(() => box);
  kept.write(drew, "new task", "Ring only by day");
  assert.equal(kept.read({ owner: "Kim", demo: false }).size, 0);
  assert.equal(kept.read(drew).size, 0);
  assert.equal(box.all.size, 0);
});

test("a demo at the same address has words of its own", () => {
  const box = storage();
  const both = keptIn(() => box);
  both.write(drew, "new task", "Mine");
  both.write({ ...drew, demo: true }, "new task", "Tried");
  assert.deepEqual([...both.read(drew)], [["new task", "Mine"]]);
  both.clear({ ...drew, demo: true });
  assert.deepEqual([...both.read(drew)], [["new task", "Mine"]]);
});

test("a window that puts its words away leaves what another one wrote since", () => {
  const box = storage();
  const [one, two] = [keptIn(() => box), keptIn(() => box)];
  one.write(drew, "new task", "First");
  two.write(drew, "new task", "First and more");
  one.drop(drew, "new task", "First");
  assert.deepEqual([...one.read(drew)], [["new task", "First and more"]]);
  two.drop(drew, "new task", "First and more");
  assert.equal(box.all.size, 0);
});

test("signing out takes only the words", () => {
  const box = storage();
  box.setItem("orchard.page-key", "k");
  const kept = keptIn(() => box);
  kept.write(drew, "new task", "Ring only by day");
  kept.write(drew, "new task in", "prj-1");
  kept.clear(drew);
  assert.deepEqual([...box.all.keys()], ["orchard.page-key"]);
});

test("a browser that stores nothing, or something odd, is no failure", () => {
  const none = keptIn(() => { throw new Error("SecurityError"); });
  assert.equal(none.write(drew, "new task", "x"), false);
  assert.equal(none.read(drew).size, 0);
  none.drop(drew, "new task", "x");
  none.clear(drew);
  const box = storage();
  for (const odd of ["", "{", "null", "[]", '{"owner":"Drew"}']) box.setItem(`orchard.words.1 ${odd}`, odd);
  assert.equal(keptIn(() => box).read(drew).size, 0);
});
