// Guards rights, data: somebody else reads nothing of what was kept, and no window loses what another one wrote
import assert from "node:assert/strict";
import { test } from "node:test";
import { keptIn, type Kept, type Parts, type Whose, type Written } from "../../src/api/kept.ts";
import { storage } from "./storage.ts";

const drew = { owner: "Drew", demo: false };
/** In no session. */
const parts = (all: Record<string, unknown>): Parts => new Map(Object.entries(all).map(([key, value]) => [key, { value }]));
/** Words for a new task, with what belongs to them. */
const task = (value: string, more: Record<string, unknown> = {}) => parts({ "new task": value, ...more });
const none = parts({});
const found = (kept: Kept, whose: Whose = drew) => Object.fromEntries([...kept.read(whose)].map(([key, { value }]) => [key, value]));
/** Windows of one browser. */
const windows = (box = storage()) => Array.from({ length: 4 }, () => keptIn(() => box)) as [Kept, Kept, Kept, Kept];

test("what was kept is read again, whatever it is, and all that belongs to the same words is one record", () => {
  const box = storage();
  const kept = keptIn(() => box);
  const all = { "new task": "Ring only by day", "new task start": { name: "Bells" }, "new task turn": { project: "prj-1" }, "new task way": { way: "interrupt", of: "1" }, "new task sent": { text: "x" }, "new task begun": { requestId: "tap-1" }, "new task in": "prj-1" };
  kept.write(drew, "new task", parts(all));
  assert.equal(kept.holds(drew, "new task", parts(all)), true);
  assert.deepEqual([...box.all.keys()], ["orchard.words.2 new task"]);
  assert.deepEqual(found(keptIn(() => box)), all);
  kept.write(drew, "new task", parts({ "new task start": { name: "Bells" } }));
  assert.deepEqual(found(keptIn(() => box)), { "new task start": { name: "Bells" } }, "a choice needs no words");
});

test("somebody else reads nothing of it, and it is gone then", () => {
  for (const name of ["orchard.words.1 new task", "orchard.words.2 new task"]) {
    const box = storage();
    box.setItem(name, '{"owner":"Drew","value":"Ring only by day"}');
    const kept = keptIn(() => box);
    assert.equal(kept.read({ owner: "Kim", demo: false }).size, 0);
    assert.equal(kept.read(drew).size, 0);
    assert.equal(box.all.size, 0);
  }
});

test("what somebody else left before the update goes, also beside newer words", () => {
  const box = storage();
  keptIn(() => box).write(drew, "new task", task("Paint"));
  box.setItem("orchard.words.1 new task", '{"owner":"Kim","value":"Private."}');
  assert.deepEqual(found(keptIn(() => box)), { "new task": "Paint" });
  assert.deepEqual([...box.all.keys()], ["orchard.words.2 new task"]);
});

test("a demo at the same address has words of its own", () => {
  const box = storage();
  const both = keptIn(() => box);
  both.write(drew, "new task", task("Mine"));
  both.write({ ...drew, demo: true }, "new task", task("Tried"));
  assert.deepEqual(found(both), { "new task": "Mine" });
  both.forget({ demo: true }, () => true);
  assert.deepEqual(found(both), { "new task": "Mine" });
});

test("a window that puts its words away leaves what another one wrote since", () => {
  const box = storage();
  const [one, two, reader] = windows(box);
  one.write(drew, "new task", task("First"));
  two.read(drew);
  two.write(drew, "new task", task("First and more"));
  one.write(drew, "new task", none);
  assert.deepEqual(found(reader), { "new task": "First and more" });
  two.write(drew, "new task", none);
  assert.equal(box.all.size, 0);
});

test("a window overwrites nothing that it never read, and knows that its own words are not kept", () => {
  const [one, two, reader] = windows();
  one.write(drew, "new task", task("First"));
  two.write(drew, "new task", task("Second"));
  assert.deepEqual([one.holds(drew, "new task", task("First")), two.holds(drew, "new task", task("Second"))], [true, false]);
  two.write(drew, "new task", none);
  assert.deepEqual(found(reader), { "new task": "First" });

  // Two reads that there is something, but has words of its own and does not show it.
  two.read(drew, () => true);
  two.write(drew, "new task", task("Second"));
  assert.equal(two.holds(drew, "new task", task("Second")), false);

  one.write(drew, "new task", none);
  two.write(drew, "new task", task("Second and more"));
  assert.equal(two.holds(drew, "new task", task("Second and more")), true, "there is room again");
});

test("nothing is added to what another window keeps: neither words to a choice, nor a tap to words", () => {
  const [one, two, reader] = windows();
  one.write(drew, "new task", parts({ "new task start": { name: "Tower", folder: "/tower" } }));
  two.write(drew, "new task", task("Paint"));
  assert.equal(two.holds(drew, "new task", task("Paint")), false);
  const tapped = task("Paint", { "new task sent": { text: "Paint" } });
  two.write(drew, "new task", tapped);
  assert.equal(two.holds(drew, "new task", tapped), false);
  assert.deepEqual(found(reader), { "new task start": { name: "Tower", folder: "/tower" } });
});

test("whoever wrote the words is told that they changed, and whoever only read them loses nothing", () => {
  const [writer, reader, changes] = windows();
  writer.write(drew, "new task", task("First"));
  for (const one of [reader, changes]) one.read(drew);
  changes.write(drew, "new task", task("Another"));
  assert.deepEqual([writer, reader, changes].map((one) => one.holds(drew, "new task", task("First"))), [false, true, false]);
});

test("words that a window changed and put back as it read them are no longer safe if another one changed them", () => {
  const [one, two, reader] = windows();
  one.write(drew, "new task", task("First"));
  two.read(drew);
  one.write(drew, "new task", task("Second"));
  assert.equal(two.holds(drew, "new task", task("First")), true, "it only read them");
  two.write(drew, "new task", task("First!"));
  two.write(drew, "new task", task("First"));
  assert.equal(two.holds(drew, "new task", task("First")), false);
  assert.deepEqual(found(reader), { "new task": "Second" });
});

test("the project of the same words is that of whoever said it last, and it is no writing", () => {
  const box = storage();
  const [one, two, reader] = windows(box);
  const at = (project: string) => task("Paint", { "new task in": project });
  one.write(drew, "new task", at("prj-1"));
  two.read(drew);
  two.write(drew, "new task", at("prj-2"), true);
  assert.deepEqual(found(reader)["new task in"], "prj-2");
  assert.deepEqual([one, two].map((kept, i) => kept.holds(drew, "new task", at(`prj-${i + 1}`))), [true, true]);
  one.write(drew, "new task", at("prj-3"), true);
  assert.deepEqual(found(reader)["new task in"], "prj-3");
  one.write(drew, "new task", task("Paint it", { "new task in": "prj-3" }));
  two.write(drew, "new task", at("prj-2"), true);
  assert.deepEqual(found(reader), { "new task": "Paint it", "new task in": "prj-3" }, "that one still shows the older words");
  assert.equal(two.holds(drew, "new task", at("prj-2")), true, "it still only read them");
  one.write(drew, "new task", none);
  two.write(drew, "new task", at("prj-1"), true);
  assert.equal(box.all.size, 0, "what was thrown away stays away");
});

test("a project alone is nothing to keep", () => {
  const box = storage();
  const kept = keptIn(() => box);
  kept.write(drew, "new task", parts({ "new task in": "prj-1" }));
  assert.equal(box.all.size, 0);
  kept.write(drew, "new task", task("Paint", { "new task in": "prj-1" }));
  kept.write(drew, "new task", parts({ "new task in": "prj-1" }));
  assert.equal(box.all.size, 0);
  box.setItem("orchard.words.2 new task", '{"owner":"Drew","in":"prj-1"}');
  assert.deepEqual([kept.read(drew).size, box.all.size], [0, 0]);
});

test("what finds no room is kept in no part and told, also a project, until there is some again", () => {
  let room = true;
  const box = storage(() => room);
  const [kept, other, reader] = windows(box);
  const [words, tapped] = [task("Paint", { "new task in": "prj-1" }), task("Paint", { "new task in": "prj-1", "new task sent": { text: "Paint" } })];
  kept.write(drew, "new task", words);
  room = false;
  kept.write(drew, "new task", task("Paint", { "new task in": "prj-2" }), true);
  assert.equal(kept.holds(drew, "new task", task("Paint", { "new task in": "prj-2" })), false);
  kept.write(drew, "new task", tapped);
  assert.equal(kept.holds(drew, "new task", tapped), false);
  assert.deepEqual(found(reader), { "new task": "Paint", "new task in": "prj-1" });
  room = true;
  kept.write(drew, "new task", words);
  other.read(drew);
  other.write(drew, "new task", task("Paint", { "new task in": "prj-3" }), true);
  room = false;
  kept.write(drew, "new task", task("Paint", { "new task in": "prj-2" }), true);
  assert.equal(kept.holds(drew, "new task", task("Paint", { "new task in": "prj-2" })), false, "also if another window said one since");
  room = true;
  kept.write(drew, "new task", tapped);
  assert.equal(kept.holds(drew, "new task", tapped), true);
  room = false;
  kept.write(drew, "new task", none);
  assert.equal(box.all.size, 0, "what no longer fits takes the older words along when it is put away");
});

test("signing out takes only the words", () => {
  const box = storage();
  box.setItem("orchard.page-key", "k");
  const kept = keptIn(() => box);
  kept.write(drew, "new task", task("Ring only by day", { "new task in": "prj-1" }));
  kept.forget(drew, () => true);
  assert.deepEqual([...box.all.keys()], ["orchard.page-key"]);
});

test("words know in which session they were written last and what belongs to them, and what goes is asked of each", () => {
  const box = storage();
  const kept = keptIn(() => box);
  const [words, answer] = [new Map([["new task", { value: "First", began: 2, mark: "3" }], ["new task start", { value: 1, began: 2, mark: "4" }]]), new Map([["answer q-1", { value: "At ten.", began: 1, mark: "2" }]])];
  kept.write(drew, "new task", words);
  kept.write(drew, "answer q-1", answer);
  kept.write({ ...drew, demo: true }, "new task", new Map([["new task", { value: "Tried", began: 1 }]]));
  assert.deepEqual(kept.read(drew), new Map([...words, ...answer]));
  box.setItem("orchard.words.1 new initiative", '{"owner":"Drew","value":"from before"}');
  const asked: unknown[] = [];
  kept.forget(drew, (one) => { asked.push(one.began); return one.began === 1; });
  assert.deepEqual(asked, [undefined, 2, 1]);
  assert.deepEqual([...box.all.keys()], ["orchard.words.2 new task", "orchard.demo-words.2 new task", "orchard.words.1 new initiative"]);
});

test("the same words of another window are still the other one's", () => {
  const [one, two, reader] = windows();
  const by = (mark: string): Parts => new Map([["new task", { value: "Paint", mark }]]);
  one.write(drew, "new task", by("1"));
  two.read(drew);
  two.write(drew, "new task", by("2"));
  assert.deepEqual([one.holds(drew, "new task", by("1")), two.holds(drew, "new task", by("2"))], [false, true]);
  one.write(drew, "new task", none);
  assert.deepEqual(found(reader), { "new task": "Paint" });
});

test("what a page from before the update left part by part becomes one record, and waits if newer words stand there", () => {
  const box = storage();
  const old = { "new task": "Paint", "new task start": { name: "Tower" }, "new task way": { way: "steer", of: "1" }, "new task in": "prj-1", "answer q-1": "At ten." };
  const leave = () => { for (const [key, value] of Object.entries(old)) box.setItem(`orchard.words.1 ${key}`, JSON.stringify({ owner: "Drew", value })); };
  leave();
  assert.deepEqual(found(keptIn(() => box)), old);
  assert.deepEqual([...box.all.keys()], ["orchard.words.2 new task", "orchard.words.2 answer q-1"]);

  leave();
  const kept = keptIn(() => box);
  assert.deepEqual(found(kept), old);
  assert.equal(box.all.size, 7);
  kept.write(drew, "new task", none);
  assert.deepEqual(found(keptIn(() => box)), old, "they come when there is room for them");
  assert.equal(box.all.has("orchard.words.1 new task"), false);
});

test("without room, what a page from before left stays where it is, is read there, and goes when it was changed or sent", () => {
  let room = true;
  const box = storage(() => room);
  const old = { "new task": "Paint", "new task in": "prj-1" };
  const before = Object.keys(old).map((key) => `orchard.words.1 ${key}`);
  const leave = () => { room = true; box.all.clear(); for (const [key, value] of Object.entries(old)) box.setItem(`orchard.words.1 ${key}`, JSON.stringify({ owner: "Drew", value })); room = false; };
  leave();
  // No window may take away what it could not put anywhere else.
  const [one, two, other, later] = windows(box);
  assert.deepEqual([found(one), found(two), found(other)], [old, old, old]);
  assert.deepEqual([...box.all.keys()], before);
  assert.equal(one.holds(drew, "new task", parts(old)), true);

  const more = task("Paint it", { "new task in": "prj-1" });
  one.write(drew, "new task", more);
  assert.equal(one.holds(drew, "new task", more), false);
  assert.deepEqual([...box.all.keys()], before);
  room = true;
  one.write(drew, "new task", more);
  assert.equal(one.holds(drew, "new task", more), true);
  assert.deepEqual([...box.all.keys()], ["orchard.words.2 new task"]);
  two.write(drew, "new task", none);
  assert.deepEqual(found(later), { "new task": "Paint it", "new task in": "prj-1" });

  leave();
  found(other);
  other.write(drew, "new task", none);
  assert.equal(box.all.size, 0, "what was sent does not come back");
});

test("another window lets go of a tap that arrives after all, and what was sent does not come back", () => {
  const [words, sent] = [task("Paint", { "new task start": { name: "Tower" } }), { "new task sent": { text: "Paint" } }];
  const tapped = new Map([...words, ...parts(sent)]);
  for (const first of [true, false]) {
    const box = storage();
    const [sender, other] = windows(box);
    sender.write(drew, "new task", tapped);
    other.read(drew);
    if (first) {
      other.write(drew, "new task", words);
      assert.deepEqual(found(keptIn(() => box)), { "new task": "Paint", "new task start": { name: "Tower" } }, "until then they are the owner's to send");
    }
    sender.write(drew, "new task", none);
    if (!first) other.write(drew, "new task", words);
    assert.equal(box.all.size, 0);
    assert.equal(other.holds(drew, "new task", words), true, "it wrote nothing that can be lost");
    other.write(drew, "new task", task("Paint it"));
    assert.deepEqual(found(keptIn(() => box)), { "new task": "Paint it" }, "what the owner writes there is kept again");
  }
});

test("the same tap once more is kept again, also if another window took all of it away", () => {
  const box = storage();
  const [one, two] = windows(box);
  const tapped = task("Paint", { "new task sent": { text: "Paint" } });
  one.write(drew, "new task", tapped);
  two.read(drew);
  one.write(drew, "new task", none);
  two.write(drew, "new task", tapped);
  assert.deepEqual([found(keptIn(() => box)), two.holds(drew, "new task", tapped)], [{ "new task": "Paint", "new task sent": { text: "Paint" } }, true]);
});

/** Words with a mark, as a page writes them, and a tap that took them and the choice beside them along. */
const says = (value: string, mark: string): Parts => new Map([["new task", { value, mark }]]);
const taps = (value: string, mark: string): Parts => new Map([...says(value, mark), ["new task start", { value: { name: "Tower" }, mark }], ["new task sent", { value: { text: value }, mark }]]);
const alone = { "new task sent": { text: "Paint" } };

test("once all that stands there went out with a tap, the words of another window stand beside it, and each takes away only its own", () => {
  for (const arrives of [true, false]) {
    const box = storage();
    const [one, two] = windows(box);
    const now = () => found(keptIn(() => box));
    one.write(drew, "new task", taps("Paint", "1"));
    two.write(drew, "new task", says("Ring", "2"));
    assert.deepEqual(now(), { "new task": "Ring", ...alone });
    two.write(drew, "new task", says("Ring by day", "3"));
    assert.deepEqual(now(), { "new task": "Ring by day", ...alone });
    one.write(drew, "new task", taps("Paint", "1"));
    assert.deepEqual(now(), { "new task": "Ring by day", ...alone }, "the same tap once more");
    assert.deepEqual([one.holds(drew, "new task", taps("Paint", "1")), two.holds(drew, "new task", says("Ring by day", "3"))], [true, true], "the tap has the words that it sent");
    assert.equal(one.holds(drew, "new task", new Map([...taps("Paint", "1"), ...says("Paint it", "4")])), false, "and no others");
    if (arrives) {
      one.write(drew, "new task", none);
      assert.deepEqual(now(), { "new task": "Ring by day" });
      assert.equal(two.holds(drew, "new task", says("Ring by day", "3")), true);
      two.write(drew, "new task", none);
    } else {
      two.write(drew, "new task", none);
      assert.deepEqual(now(), alone);
      assert.equal(one.holds(drew, "new task", taps("Paint", "1")), true);
      one.write(drew, "new task", none);
    }
    assert.equal(box.all.size, 0);
  }
});

test("a failed write beside an unseen tap gives no right to erase or replace it", () => {
  for (const clears of [true, false]) {
    let room = true;
    const box = storage(() => room);
    const [one, two, reader] = windows(box);
    two.read(drew);
    one.write(drew, "new task", taps("Paint", "1"));
    room = false;
    two.write(drew, "new task", says("Ring only by day", "2"));
    assert.equal(two.holds(drew, "new task", says("Ring only by day", "2")), false);
    room = true;
    two.write(drew, "new task", clears ? none : says("Ring", "3"));
    assert.deepEqual(reader.read(drew).get("new task sent"), { value: { text: "Paint" }, mark: "1", began: undefined });
    assert.equal(reader.read(drew).get("new task")?.value, clears ? "Paint" : "Ring");
  }
});

test("there is room for one tap, so a second one is told and takes only its own words along", () => {
  const box = storage();
  const [one, two] = windows(box);
  one.write(drew, "new task", taps("Paint", "1"));
  two.write(drew, "new task", says("Ring", "2"));
  for (const end of ["sent", "begun"]) {
    const second: Parts = new Map([...says("Ring", "3"), [`new task ${end}`, { value: { text: "Ring" }, mark: "3" }]]);
    two.write(drew, "new task", second);
    assert.equal(two.holds(drew, "new task", second), false);
    assert.deepEqual(found(keptIn(() => box)), { "new task": "Ring", ...alone });
  }
  two.write(drew, "new task", none);
  assert.deepEqual(found(keptIn(() => box)), alone);
});

test("nothing goes for the words of another window that no tap sent", () => {
  const sent = taps("Paint", "1");
  const all: Parts[] = [["new task", { value: "Paint it", mark: "2" }], ["new task start", { value: { name: "Bells" }, mark: "2" }], ["new task way", { value: "interrupt", mark: "2" }], ["new task", { value: "Paint" }]].map((since) => new Map([...sent, since as [string, Written]]));
  // Nobody knows what a tap from before there were marks took.
  for (const stood of [...all, task("Paint", alone)]) {
    const box = storage();
    const [one, two] = windows(box);
    one.write(drew, "new task", stood);
    const stands = [...box.all];
    two.write(drew, "new task", says("Ring", "3"));
    assert.deepEqual([[...box.all], two.holds(drew, "new task", says("Ring", "3"))], [stands, false]);
  }
});

test("a page finds what another window wrote there since, once, and then writes on from it", () => {
  const box = storage();
  const [one, two] = windows(box);
  const sent = taps("Paint", "1");
  assert.equal(one.catchUp(drew, "new task", sent), undefined);
  one.write(drew, "new task", sent);
  assert.equal(one.catchUp(drew, "new task", sent), undefined);
  two.write(drew, "new task", says("Ring", "2"));
  assert.deepEqual(one.catchUp(drew, "new task", sent), new Map([["new task", { value: "Ring", began: undefined, mark: "2" }], ["new task sent", { value: { text: "Paint" }, began: undefined, mark: "1" }]]));
  assert.equal(one.catchUp(drew, "new task", sent), undefined);
  one.write(drew, "new task", says("Ring\n\nPaint", "3"));
  assert.deepEqual(found(keptIn(() => box)), { "new task": "Ring\n\nPaint" });
  assert.deepEqual([one.holds(drew, "new task", says("Ring\n\nPaint", "3")), two.holds(drew, "new task", says("Ring", "2"))], [true, false]);
});

test("a tap that a page finds beside such words stays the other window's", () => {
  const box = storage();
  const [one, two] = windows(box);
  one.write(drew, "new task", says("Paint", "0"));
  two.read(drew);
  two.write(drew, "new task", taps("Paint", "1"));
  assert.equal(one.catchUp(drew, "new task", says("Paint", "0"))?.size, 3);
  one.write(drew, "new task", says("Ring", "2"));
  assert.deepEqual(found(keptIn(() => box)), { "new task": "Ring", ...alone });
});

test("words that are only in the page are not given up for those of another window, unless a tap has them", () => {
  let room = true;
  const [one, two] = windows(storage(() => room));
  one.write(drew, "new task", says("Paint", "0"));
  two.read(drew);
  room = false;
  one.write(drew, "new task", taps("Paint it", "1"));
  room = true;
  two.write(drew, "new task", says("Ring", "2"));
  assert.equal(one.holds(drew, "new task", taps("Paint it", "1")), false);
  assert.equal(one.catchUp(drew, "new task", says("Paint it", "1")), undefined);
  assert.deepEqual(one.catchUp(drew, "new task", taps("Paint it", "1"))?.get("new task")?.value, "Ring");
});

test("only the very same in the same place and session is what a window knows, and goes for what it writes", () => {
  for (const other of [new Map([["new task", { value: "Paint", mark: "1", began: 2 }]]), new Map([["new task start", { value: "Paint", mark: "1", began: 1 }]])]) {
    const box = storage();
    const [one, two] = windows(box);
    one.write(drew, "new task", new Map([["new task", { value: "Paint", mark: "1", began: 1 }]]));
    two.read(drew);
    two.write(drew, "new task", other);
    const stands = [...box.all];
    one.write(drew, "new task", task("Ring"));
    assert.deepEqual([[...box.all], one.holds(drew, "new task", task("Ring"))], [stands, false]);
  }
});

test("a part that cannot be taken away is told", () => {
  let room = true;
  const [writer, reader] = windows(storage(() => room));
  writer.write(drew, "new task", task("Paint", { "new task start": { name: "Tower" } }));
  reader.read(drew);
  room = false;
  reader.write(drew, "new task", task("Paint"));
  assert.equal(reader.holds(drew, "new task", task("Paint")), false);
});

test("a browser that stores nothing, or something odd, is no failure", () => {
  const nowhere = keptIn(() => { throw new Error("SecurityError"); });
  nowhere.write(drew, "new task", task("x"));
  assert.equal(nowhere.holds(drew, "new task", task("x")), false);
  assert.equal(nowhere.read(drew).size, 0);
  nowhere.write(drew, "new task", none);
  nowhere.forget(drew, () => true);
  for (const version of [1, 2]) {
    const box = storage();
    for (const odd of ["", "{", "null", "[]", "3", '{"owner":"Drew"}', '{"owner":"Drew","beside":3}', '{"owner":"Drew","beside":{"start":null}}']) box.setItem(`orchard.words.${version} ${odd}`, odd);
    assert.deepEqual([keptIn(() => box).read(drew).size, box.all.size], [0, 0]);
  }
});
