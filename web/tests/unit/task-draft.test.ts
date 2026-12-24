import assert from "node:assert/strict";
import { test } from "node:test";
import { withOutcome } from "../../src/screens/taskDraft.ts";

const TEMPLATE = "# Build a change\n\n## Outcome\n\nWho can do what.\n\n## Acceptance\n\n- Each case.\n";

test("the outcome is written once and becomes the first section of the design", () => {
  const typed = withOutcome(TEMPLATE, "", "Bells rest.\n\nAlso on $1 days.", TEMPLATE);
  assert.equal(typed, TEMPLATE.replace("Who can do what.", () => "Bells rest.\n\nAlso on $1 days."));
  assert.equal(withOutcome(typed, "Bells rest.\n\nAlso on $1 days.", "", TEMPLATE), TEMPLATE, "without one, the hint is back");
});

test("it follows in a design that is written already, but never takes the place of other words", () => {
  const written = TEMPLATE.replace("- Each case.", "- At ten it is quiet.");
  const typed = withOutcome(written, "", "Bells rest", TEMPLATE);
  assert.match(typed, /## Outcome\n\nBells rest\n\n## Acceptance\n\n- At ten it is quiet\.\n$/);
  const own = typed.replace("Bells rest", "My own words");
  assert.equal(withOutcome(own, "Bells rest", "Bells sleep", TEMPLATE), own);
});

test("a template without that section, or one that ends with it, stays whole", () => {
  const other = "# Ask\n\n## Question\n\nWhat?\n";
  assert.equal(withOutcome(other, "", "Bells rest", other), other);
  const last = "# Ask\n\n## Outcome\n\nWhat?\n";
  assert.equal(withOutcome(last, "", "Bells rest", last), "# Ask\n\n## Outcome\n\nBells rest\n");
});
