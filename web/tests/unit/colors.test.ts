// Guards nothing
import assert from "node:assert/strict";
import { test } from "node:test";
import { partsOf } from "../../src/text/code.ts";
import { KINDS, languageOf, type Language, type Parts } from "../../src/text/colors.ts";

const colored = async (language: Language, lines: string[]) => {
  const all: Parts[] = [];
  for await (const some of partsOf(language, lines)) all.push(...some);
  return all;
};
/** The words of a line that have a kind, as `kind:word`. */
const said = (line: string, parts: Parts) => {
  const out: string[] = [];
  for (let i = 0, at = 0; i < parts.length; i += 2) {
    const word = line.slice(at, (at += parts[i]!)).trim();
    if (word && parts[i + 1]) out.push(`${KINDS[parts[i + 1]!]}:${word}`);
  }
  return out;
};
const words = async (language: Language, lines: string[]) => (await colored(language, lines)).map((parts, i) => said(lines[i]!, parts));

test("each language has the kinds that one looks for", async () => {
  const cases: [Language, string, string[]][] = [
    ["rust", '+    let word = "late"; // why', ["keyword:let", 'string:"late"', "comment:// why"]],
    ["typescript", "+const n: number = 42;", ["keyword:const", "value:42"]],
    ["tsx", '+return <Button size="sm" />;', ["keyword:return", 'string:"sm"']],
    ["css", "+.note { color: red; } /* loud */", ["name:color", "value:red", "comment:/* loud */"]],
    ["json", '+{ "name": true, "at": "late" }', ["name:name", "value:true", 'string:"late"']],
    ["markdown", "+# A title", ["name:A title"]],
  ];
  for (const [language, line, wanted] of cases) {
    const [has] = await words(language, [line]);
    for (const word of wanted) assert.ok(has!.some((one) => one.includes(word) || one.replace(/["]/g, "") === word), `${language}: ${word} is not in ${has}`);
  }
});

test("a piece from the middle of a file has the colors that it has in the whole one", async () => {
  const json = await words("json", ["@@ -7,3 +7,4 @@", '     "name": "a",', "   },", '+  "version": 2', " }"]);
  assert.deepEqual([json[1]![0]!.replaceAll('"', ""), json[1]!.at(-1), json[3]![0]!.replaceAll('"', "")], ["name:name", 'string:"a"', "name:version"]);
  const css = await words("css", ["@@ -7,3 +7,4 @@", "   margin: 0;", "+  color: red;", " }", "@@ -20 +21 @@", " .note { color: red; }"]);
  assert.deepEqual([css[1]![0], css[2]![0], css[2]![1]], ["name:margin", "name:color", "value:red"]);
  assert.ok(css[5]!.includes("name:color"));
});

test("a comment that opens only in what was there before colors nothing of what is there now", async () => {
  const [, , now, , both] = await words("typescript", ["@@ -1,3 +1,3 @@", "-/* gone", "+const a = 1;", "-still gone */", " const b = 2;"]);
  assert.deepEqual([now![0], both![0]], ["keyword:const", "keyword:const"]);
  const [, , after] = await words("typescript", ["+/* new", "-let a = 1;", " in the comment"]);
  assert.deepEqual(after, ["comment:in the comment"]);
});

test("a comment goes on over many lines, and ends with its piece of the file", async () => {
  const long = ["@@ -1 +1,80 @@", "+/* opens", ...Array.from({ length: 78 }, () => "+const a = 1;"), "@@ -200 +300 @@", "+const a = 1;"];
  const all = await words("typescript", long);
  assert.deepEqual(all[79], ["comment:const a = 1;"]);
  assert.equal(all[81]![0], "keyword:const");
});

test("the parts never reach beyond their line, whatever is in it", async () => {
  const lines = ["@@ -1 +1 @@ fn", "+let a = 1;\r", "-\u202E\"x\u0000 `${", "\\ No newline at end of file", "", "+", "+" + "let a = 1; ".repeat(300), "+שלום 🍎 = `", " \u2028let b"];
  const parts = await colored("typescript", lines);
  assert.equal(parts.length, lines.length);
  parts.forEach((one, i) => assert.ok(one.reduce((sum, n, at) => (at % 2 ? sum : sum + n), 0) <= lines[i]!.length, `line ${i}`));
  assert.deepEqual([parts[0], parts[3], parts[4]], [[], [], []], "what is no code has no parts");
  assert.deepEqual(said(lines[6]!, parts[6]!), [], "a line without an end stays plain");
  assert.equal(said(lines[1]!, parts[1]!)[0], "keyword:let", "also where lines end as on Windows");
});

test("however dense the code is, the page never gets more parts than it can draw", async () => {
  const count = (all: Parts[]) => all.reduce((sum, parts) => sum + parts.length / 2, 0);
  const dense = Array.from({ length: 640 }, () => `+${"1,".repeat(50)}`);
  for (const lines of [dense, dense.flatMap((line) => ["@@ -1 +1 @@", line]), Array.from({ length: 32 }, () => `+${"1,".repeat(990)}`)]) {
    const has = count(await colored("typescript", lines));
    assert.ok(has <= 600 + 24 * lines.length, `${lines.length} lines have ${has} parts`);
  }
  // One dense line among usual ones keeps all of its colors.
  const [, , one] = await words("typescript", ["+const a = 1;", "+const b = 2;", `+const all = [${"1, ".repeat(200)}];`, "+const c = 3;"]);
  assert.equal(one!.length, 201);
});

test("a slow computer gets the same colors", async (t) => {
  const line = '+const n: number = 42; // "why"';
  const usual = await words("typescript", [line]);
  let now = 0;
  t.mock.method(Date, "now", () => (now += 1000));
  assert.deepEqual(await words("typescript", [line]), usual);
});

test("the ending of a name says the language, and any other stays plain", () => {
  assert.deepEqual(["a/b.rs", "x.d.ts", "Page.TSX", "s.mjs", "p.css", "package.json", "README.md"].map(languageOf), ["rust", "typescript", "tsx", "tsx", "css", "json", "markdown"]);
  assert.deepEqual(["Makefile", "a.py", "rs", "x.constructor", "x.__proto__", ""].map(languageOf), Array(6).fill(undefined));
});
