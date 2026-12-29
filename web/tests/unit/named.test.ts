// Guards nothing
import assert from "node:assert/strict";
import { test } from "node:test";
import { guess } from "../../src/screens/named.ts";

for (const [words, name] of [
  ["Build me a small website for my sister's bakery that shows the opening hours.", "Small website for my sister's"],
  ["I want an app to track my plants", "Track my plants"],
  ["A website where people can book my cabin", "Book my cabin"],
  ["Something to track my spending", "Track my spending"],
  ["I want an app. It tracks my plants", "Tracks my plants"],
  ["App for recipes", "App for recipes"],
  ["Yes, build it", ""],
  ["Turn this into a task", ""],
  ["A website", ""],
  ["Recipe box", "Recipe box"],
  ["please make a new project called Rook, it plays chess", "Rook"],
  ["A board named Tide Clock that shows the sea", "Tide Clock"],
  ["A/B tests for the shop", "A/B tests for the shop"],
  ["A tool named “tide-clock” for my desk", "Tide-clock"],
  ["Habit tracker: one tap a day", "Habit tracker"],
  ["Sort my photos by the place where I took them", "Sort my photos"],
  ["Eine kleine Seite über Vögel", "Eine kleine Seite über Vögel"],
  ["", ""],
  ["Can you make a", ""],
  ["🌱", "🌱"],
] as const) {
  test(`“${words}” is called ${name || "nothing"}`, () => assert.equal(guess(words), name));
}

test("a name stays short, whatever the words are", () => {
  assert.equal([...guess("x".repeat(500))].length, 40);
  assert.ok([...guess("extraordinarily complicated administrative infrastructure visualisation")].length <= 40);
});

for (const [goal, name] of [
  ["The first run is calm", "First run is calm"],
  ["Our tests are quick, so that nobody waits", "Tests are quick"],
  ["Nobody leaves it.", "Nobody leaves it"],
  ["People can read long logs", "People can read long logs"],
  ["The first run of it is what we want", "First run of it"],
] as const) {
  test(`an initiative about “${goal}” is called ${name}`, () => assert.equal(guess(goal, true), name));
}
