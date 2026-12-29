// Guards tap, data: what is left out of a list, what the tap accepts, and that no choice is lost
import assert from "node:assert/strict";
import { test } from "node:test";
import { askingAbout, leftOut } from "../../src/screens/suggested.ts";

const line = (key: string, ...on: string[]) => ({ key, waits: on.map((onNew) => ({ onNew, says: "", why: "", reached: false, until: "merged" as const })) });

test("what waits for a task that is left out goes with it, through any number of others and in any order", () => {
  const lines = [line("last", "middle"), line("middle", "first"), line("first"), line("alone")];
  assert.deepEqual([...leftOut(lines, ["first"])], [["first", {}], ["middle", { because: "first" }], ["last", { because: "middle" }]]);
  assert.deepEqual([...leftOut(lines, ["last"])], [["last", {}]]);
  assert.deepEqual([...leftOut(lines, [])], []);
});

test("a wait that is over holds too, because the tap itself can be what ends it", () => {
  const over = { key: "then", waits: [{ onNew: "first", says: "", why: "", reached: true, until: "design_approved" as const }] };
  assert.deepEqual([...leftOut([line("first"), over], ["first"]).keys()], ["first", "then"]);
});

test("a task that the owner left out themselves stays theirs, and a key that is not in the list is nothing", () => {
  assert.deepEqual([...leftOut([line("a"), line("b", "a")], ["b", "a", "gone"])], [["a", {}], ["b", {}]]);
});

test("the Lead reads which task it is about, and no word of the owner goes away", () => {
  const one = askingAbout("", "Export button");
  assert.equal(one, "About “Export button” in your list of new tasks: ");
  assert.equal(askingAbout(one, "Import button"), "About “Import button” in your list of new tasks: ", "nothing was written about the first");
  assert.equal(askingAbout(`${one}Make it green.`, "Import button"), "About “Export button” in your list of new tasks: Make it green.\n\nAbout “Import button” in your list of new tasks: ");
  assert.equal(askingAbout("My own words", "Export button"), "My own words\n\nAbout “Export button” in your list of new tasks: ");
  const twice = askingAbout("My own words", "Export button");
  assert.equal(askingAbout(twice, "Export button"), twice);
});
