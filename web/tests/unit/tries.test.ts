// Guards tap: how often a run starts again stands there before the yes
import assert from "node:assert/strict";
import { test } from "node:test";
import { lastToChange, triesSay, whatItDoes } from "../../src/ui/words.ts";

test("a start says what a no leads to and how many runs that can be, and promises nothing at 0", () => {
  const change = ["Implement"];
  assert.equal(triesSay({ tries: 3, runs: 6, change }), "If a check of Implement fails, or an agent ends without a result, Orchard sends the work back by itself, 3 times at most. So up to 6 runs");
  assert.match(triesSay({ tries: 1, runs: 2, change }), /by itself, once at most\. So up to 2 runs$/);
  assert.equal(triesSay({ tries: 0, runs: 3, change }), "If a check of Implement fails, or an agent ends without a result, it waits for you");
});

test("a start without a phase that changes files says nothing about checks", () => {
  assert.match(triesSay({ tries: 2, runs: 3, change: [] }), /^If an agent ends without a result, Orchard/);
  assert.match(triesSay({ tries: 2, runs: 3, change: ["Implement", "Repair"], each: "task" }), /check of Implement or Repair fails.*2 times at most in each task\./);
});

test("only the last phase that changes files is repaired", () => {
  const phases = [{ name: "Reproduce", readOnly: false }, { name: "Repair", readOnly: false }, { name: "Review", readOnly: true }];
  assert.equal(lastToChange(phases)?.name, "Repair");
  assert.equal(lastToChange(phases.slice(2)), undefined);
});

test("beside the name of an agent stands what it does with the task", () => {
  const [builds, checks, reviews] = [{ readOnly: false }, { readOnly: true }, { readOnly: true, review: true }];
  assert.equal(whatItDoes({}, [builds, checks, reviews]), "Builds it");
  assert.equal(whatItDoes({}, [reviews]), "Reviews it");
  assert.equal(whatItDoes({}, [{ readOnly: false, partOf: "Build" }]), "Builds it");
  assert.equal(whatItDoes({}, [{ readOnly: true, partOf: "Decide" }, { readOnly: false, partOf: "Decide" }]), "Works on it", "it only saves its document");
  assert.equal(whatItDoes({}, [checks, reviews]), "Works on it");
  assert.equal(whatItDoes({}, []), "Works on it", "no phase is chosen");
  assert.equal(whatItDoes({ review: {} as never }, [checks]), "Reviews it", "somebody else's change");
});
