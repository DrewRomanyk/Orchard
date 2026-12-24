import assert from "node:assert/strict";
import { test } from "node:test";
import { hintOf, holdsOutcome, withOutcome } from "../../src/screens/taskDraft.ts";

const TEMPLATE = "# Build a change\n\n## Outcome\n\nWho can do what.\n\n## Acceptance\n\n- Each case.\n";
const HINT = hintOf(TEMPLATE)!;

test("the outcome is written once and becomes the first section of the design", () => {
  const typed = withOutcome(TEMPLATE, "", "Bells rest.\n\nAlso on $1 days.", HINT);
  assert.equal(typed, TEMPLATE.replace("Who can do what.", () => "Bells rest.\n\nAlso on $1 days."));
  assert.equal(withOutcome(typed, "Bells rest.\n\nAlso on $1 days.", "", HINT), TEMPLATE, "without one, the hint is back");
});

test("it follows in a design that is written already, but never takes the place of other words", () => {
  const written = TEMPLATE.replace("- Each case.", "- At ten it is quiet.");
  const typed = withOutcome(written, "", "Bells rest", HINT);
  assert.match(typed, /## Outcome\n\nBells rest\n\n## Acceptance\n\n- At ten it is quiet\.\n$/);
  const own = typed.replace("Bells rest", "My own words");
  assert.equal(withOutcome(own, "Bells rest", "Bells sleep", HINT), own);
});

test("a template without that section, or one that ends with it, stays whole", () => {
  const other = "# Ask\n\n## Question\n\nWhat?\n";
  assert.equal(withOutcome(other, "", "Bells rest", hintOf(other)), other);
  const last = "# Ask\n\n## Outcome\n\nWhat?\n";
  assert.equal(withOutcome(last, "", "Bells rest", hintOf(last)), "# Ask\n\n## Outcome\n\nBells rest\n");
});

test("an outcome with lines that look like headings is taken out whole", () => {
  const words = "Bells rest.\n\n# At night\n\n## Always\n\nNo ring.";
  const typed = withOutcome(TEMPLATE, "", words, HINT);
  assert.equal(typed, TEMPLATE.replace("Who can do what.", words));
  assert.ok(holdsOutcome(typed, words, HINT));
  assert.equal(withOutcome(typed, words, "Bells sleep", HINT), TEMPLATE.replace("Who can do what.", "Bells sleep"));
});

test("a section with one more word of the owner does not hold the outcome any more", () => {
  const typed = withOutcome(TEMPLATE, "", "Bells rest", HINT);
  assert.ok(holdsOutcome(typed.replace("- Each case.", "- At ten."), "Bells rest", HINT));
  for (const own of ["Bells rest now", "Bells rest\nnow", "Bells rest\n\nAnd more.", "So Bells rest", ""]) {
    assert.ok(!holdsOutcome(typed.replace("Bells rest", own), "Bells rest", HINT), own);
  }
  assert.ok(!holdsOutcome(typed.replace("## Outcome", "## Aim"), "Bells rest", HINT));
});

test("a section without a hint can be filled and emptied", () => {
  const empty = "## Outcome\n\n## Acceptance\n";
  assert.equal(hintOf(empty), "");
  const typed = withOutcome(empty, "", "Bells rest", "");
  assert.equal(typed, "## Outcome\n\nBells rest\n\n## Acceptance\n");
  assert.equal(withOutcome(typed, "Bells rest", "", ""), empty);
});
