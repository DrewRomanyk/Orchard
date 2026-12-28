import assert from "node:assert/strict";
import { test } from "node:test";
import { guessName } from "../../src/screens/named.ts";

for (const [words, name] of [
  ["Build me a small website for my sister's bakery that shows the opening hours.", "Small website for my sister's"],
  ["I want an app to track my plants", "App"],
  ["Recipe box", "Recipe box"],
  ["please make a new project called Rook, it plays chess", "Rook"],
  ["A board named Tide Clock that shows the sea", "Tide Clock"],
  ["A/B tests for the shop", "A/B tests for the shop"],
  ["A tool named “tide-clock” for my desk", "Tide-clock"],
  ["Habit tracker: one tap a day", "Habit tracker"],
  ["Sort my photos by the place where I took them", "Sort my photos"],
  ["Eine kleine Seite über Vögel", "Eine kleine Seite über Vögel"],
  ["", "New project"],
  ["Can you make a", "New project"],
  ["🌱", "🌱"],
] as const) {
  test(`“${words}” is called ${name}`, () => assert.equal(guessName(words), name));
}

test("a name stays short, whatever the words are", () => {
  assert.equal([...guessName("x".repeat(500))].length, 40);
  assert.ok([...guessName("extraordinarily complicated administrative infrastructure visualisation")].length <= 40);
});
