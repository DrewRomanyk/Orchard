import assert from "node:assert/strict";
import { test } from "node:test";
import { keptIn, type Kept, type Whose } from "../../src/api/kept.ts";
import { storage } from "./storage.ts";

const drew = { owner: "Drew", demo: false };
/** Written in no session, one after the other. */
let clock = 0;
const now = (value: unknown) => ({ value, at: ++clock });
const found = (kept: Kept, whose: Whose = drew) => [...kept.read(whose)].map(([key, { value }]) => [key, value]);

test("what was kept is read again, whatever it is", () => {
  const box = storage();
  const kept = keptIn(() => box);
  kept.write(drew, "new task", now("Ring only by day"));
  assert.equal(kept.holds(drew, "new task", "Ring only by day"), true);
  kept.write(drew, "new task start", now({ name: "Bells" }));
  assert.deepEqual(found(keptIn(() => box)), [["new task", "Ring only by day"], ["new task start", { name: "Bells" }]]);
});

test("somebody else reads nothing of it, and it is gone then", () => {
  const box = storage();
  const kept = keptIn(() => box);
  kept.write(drew, "new task", now("Ring only by day"));
  assert.equal(kept.read({ owner: "Kim", demo: false }).size, 0);
  assert.equal(kept.read(drew).size, 0);
  assert.equal(box.all.size, 0);
});

test("a demo at the same address has words of its own", () => {
  const box = storage();
  const both = keptIn(() => box);
  both.write(drew, "new task", now("Mine"));
  both.write({ ...drew, demo: true }, "new task", now("Tried"));
  assert.deepEqual(found(both), [["new task", "Mine"]]);
  both.forget({ demo: true }, () => true);
  assert.deepEqual(found(both), [["new task", "Mine"]]);
});

test("a window that puts its words away leaves what another one wrote since", () => {
  const box = storage();
  const [one, two] = [keptIn(() => box), keptIn(() => box)];
  one.write(drew, "new task", now("First"));
  two.read(drew);
  two.write(drew, "new task", now("First and more"));
  one.drop(drew, "new task");
  assert.deepEqual(found(keptIn(() => box)), [["new task", "First and more"]]);
  two.drop(drew, "new task");
  assert.equal(box.all.size, 0);
});

test("a window overwrites nothing that it never read, and knows that its own words are not kept", () => {
  const box = storage();
  const [one, two, reader] = [keptIn(() => box), keptIn(() => box), keptIn(() => box)];
  one.write(drew, "new task", now("First"));
  two.write(drew, "new task", now("Second"));
  assert.deepEqual([one.holds(drew, "new task", "First"), two.holds(drew, "new task", "Second")], [true, false]);
  two.drop(drew, "new task");
  assert.deepEqual(found(reader), [["new task", "First"]]);

  // Two reads that there is something, but has words of its own and does not show it.
  two.read(drew, () => true);
  two.write(drew, "new task", now("Second"));
  assert.equal(two.holds(drew, "new task", "Second"), false);

  one.drop(drew, "new task");
  two.write(drew, "new task", now("Second and more"));
  assert.equal(two.holds(drew, "new task", "Second and more"), true, "there is room again");
});

test("whoever wrote the words is told that they changed, and whoever only read them loses nothing", () => {
  const box = storage();
  const [writer, reader, changes] = [keptIn(() => box), keptIn(() => box), keptIn(() => box)];
  writer.write(drew, "new task", now("First"));
  for (const one of [reader, changes]) one.read(drew);
  changes.write(drew, "new task", now("Another"));
  assert.deepEqual([writer, reader, changes].map((one) => one.holds(drew, "new task", "First")), [false, true, false]);
});

test("words that a window changed and put back as it read them are no longer safe if another one changed them", () => {
  const box = storage();
  const [one, two] = [keptIn(() => box), keptIn(() => box)];
  one.write(drew, "new task", now("First"));
  two.read(drew);
  one.write(drew, "new task", now("Second"));
  assert.equal(two.holds(drew, "new task", "First"), true, "it only read them");
  two.write(drew, "new task", now("First!"));
  two.write(drew, "new task", now("First"));
  assert.equal(two.holds(drew, "new task", "First"), false);
  assert.deepEqual(found(keptIn(() => box)), [["new task", "Second"]]);
});

test("what no longer fits takes the older words along when it is put away", () => {
  const box = storage();
  let full = false;
  const kept = keptIn(() => ({ ...box, setItem: (name, value) => { if (full) throw new DOMException("full", "QuotaExceededError"); box.setItem(name, value); }, length: box.length }));
  kept.write(drew, "answer q-1", now("At ten."));
  full = true;
  kept.write(drew, "answer q-1", now("At ten, but not on Sundays."));
  assert.equal(kept.holds(drew, "answer q-1", "At ten, but not on Sundays."), false);
  kept.drop(drew, "answer q-1");
  assert.equal(box.all.size, 0);
});

test("signing out takes only the words", () => {
  const box = storage();
  box.setItem("orchard.page-key", "k");
  const kept = keptIn(() => box);
  kept.write(drew, "new task", now("Ring only by day"));
  kept.write(drew, "new task in", now("prj-1"));
  kept.forget(drew, () => true);
  assert.deepEqual([...box.all.keys()], ["orchard.page-key"]);
});

test("words know when and in which session they were written last, and what goes is asked of each", () => {
  const box = storage();
  const kept = keptIn(() => box);
  kept.write(drew, "new task", { value: "First", session: "older", at: 1 });
  kept.write(drew, "answer q-1", { value: "At ten.", session: "older", at: 2 });
  kept.write({ ...drew, demo: true }, "new task", { value: "Tried", session: "older", at: 2 });
  kept.write(drew, "new task", { value: "First and more", session: "newer", at: 3 });
  box.setItem("orchard.words.1 new task in", '{"owner":"Drew","value":"prj-1"}');
  const all = [{ value: "First and more", session: "newer", at: 3 }, { value: "At ten.", session: "older", at: 2 }, { value: "prj-1", session: undefined, at: 0 }];
  assert.deepEqual([...kept.read(drew).values()], all);
  const asked: unknown[] = [];
  kept.forget(drew, (one) => { asked.push(one); return one.session === "older"; });
  assert.deepEqual(asked, [all[0], all[1], all[2]]);
  assert.deepEqual([...box.all.keys()], ["orchard.words.1 new task", "orchard.demo-words.1 new task", "orchard.words.1 new task in"]);
});

test("a browser that stores nothing, or something odd, is no failure", () => {
  const none = keptIn(() => { throw new Error("SecurityError"); });
  none.write(drew, "new task", now("x"));
  assert.equal(none.holds(drew, "new task", "x"), false);
  assert.equal(none.read(drew).size, 0);
  none.drop(drew, "new task");
  none.forget(drew, () => true);
  const box = storage();
  for (const odd of ["", "{", "null", "[]", '{"owner":"Drew"}']) box.setItem(`orchard.words.1 ${odd}`, odd);
  assert.equal(keptIn(() => box).read(drew).size, 0);
});
