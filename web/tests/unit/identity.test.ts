// Guards nothing
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { asKey, COLORS, contrast, drawnIn, ENOUGH, isEmoji, isKey, rgb, taskName } from "../../src/ui/identity.ts";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

test("the page and the Host offer the same colors, and none of them means something else", () => {
  const rust = /COLORS: \[&str; \d+\] = \[([^\]]*)\]/.exec(read("../../../crates/core/src/identity.rs"))![1]!;
  assert.deepEqual([...rust.matchAll(/"(#\w+)"/g)].map(([, color]) => color), Object.keys(COLORS));
  for (const color of Object.keys(COLORS)) assert.ok(contrast(rgb(color), rgb("#ffffff")) >= ENOUGH, `the mark on ${color}`);
  const meaning = [...read("../../src/theme.css").matchAll(/--color-(?:needs|working|done|destructive)[\w-]*: ([^;]*);/g)].flatMap(([, value]) => value!.match(/#\w{6}/g) ?? []);
  assert.ok(meaning.length > 10);
  assert.deepEqual(Object.keys(COLORS).filter((color) => meaning.includes(color)), []);
});

test("what is drawn of any color can be seen in light and in dark", () => {
  const steps = [0, 51, 102, 153, 204, 255].map((one) => one.toString(16).padStart(2, "0"));
  const all = [...Object.keys(COLORS), ...steps.flatMap((r) => steps.flatMap((g) => steps.map((b) => `#${r}${g}${b}`)))];
  for (const color of all) {
    for (const [scheme, { sign, tile }] of Object.entries(drawnIn(color))) {
      assert.ok(contrast(rgb(sign), rgb(tile)) >= ENOUGH - .05, `${color} in ${scheme}: ${sign} on ${tile}`);
    }
  }
  assert.equal(drawnIn("#4338ca").light.sign, "#4338ca", "one that can be seen stays as it is");
  assert.deepEqual(drawnIn("red; x"), drawnIn("#52606d"), "only a color gets into the page");
});

test("an emoji is exactly one, and nothing else is", () => {
  for (const one of ["🚀", "👩‍🚀", "🇩🇪", "👍🏽", "❤️", "❤", "1️⃣", "🏴󠁧󠁢󠁳󠁣󠁴󠁿", " 🌱 "]) assert.ok(isEmoji(one), one);
  for (const no of ["", "a", "1", "#", "🚀🚀", "🚀a", "👩‍🚀🚀", "\u200d", "<b>"]) assert.ok(!isEmoji(no), no);
});

test("a key is typed in capitals, and a task is named by it", () => {
  assert.equal(asKey("rg w-1x"), "RGW1");
  assert.deepEqual(["RG", "R2D2", "ABCD"].map(isKey), [true, true, true]);
  assert.deepEqual(["", "R", "1AB", "ABCDE", "ab"].map(isKey), [false, false, false, false, false]);
  assert.deepEqual(taskName(" rgw-14 "), { key: "RGW", number: "14" });
  for (const no of ["t12", "RGW", "RGW-0", "RGW-014", "R-1", "t-aside", "ABCDE-1", "RGW-1-2"]) assert.equal(taskName(no), undefined, no);
});

/** Where the name of a project is drawn, whatever the variable is called. */
test("there is one way to draw a project", () => {
  const src = new URL("../../src/", import.meta.url);
  const files = readdirSync(src, { recursive: true, encoding: "utf8" }).filter((file) => /\.tsx$/.test(file) && file !== "ui/project.tsx");
  const second = files.filter((file) => /<(Inert|OneLine|OneName)[^>]* text=\{(project|projects|known|its\.project|one\.project)!?(\?)?(\.name)?[ }?]/.test(readFileSync(new URL(file, src), "utf8")));
  // Handed on as a mere text, where the page has the project itself.
  const handed = files.flatMap((file) => [...readFileSync(new URL(file, src), "utf8").matchAll(/ (\w+)=\{(?:project|its\.project)\.name\}/g)].map(([, to]) => `${file} ${to}`));
  assert.deepEqual(handed.filter((one) => !one.endsWith(" name")), [], "`name` is what the tab of the browser says");
  const archived = readFileSync(new URL("screens/Archived.tsx", src), "utf8");
  assert.doesNotMatch(archived, /<(Inert|OneLine)[^>]* text=\{(one\.)?name\}/);
  // Only for a project that is not there any more, of which nothing but the name is known.
  assert.deepEqual(second, ["screens/TryIt.tsx"]);
  const lists = files.filter((file) => /<select/.test(readFileSync(new URL(file, src), "utf8")) && /projects\.map\(.*<option/.test(readFileSync(new URL(file, src), "utf8")));
  assert.deepEqual(lists, []);
});
