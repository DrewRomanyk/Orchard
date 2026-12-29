// Guards leaves: a stranger's text stays text
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ViteDevServer } from "vite";
import { blocks, inline, inName, plain } from "../../src/text/inert.ts";
import { pageLoader } from "./page.ts";

let vite: ViteDevServer;
let text: typeof import("../../src/text/Text.tsx");
before(async () => {
  vite = await pageLoader();
  text = (await vite.ssrLoadModule("/src/text/Text.tsx")) as typeof text;
});
after(() => vite.close());

const show = (value: string) => renderToStaticMarkup(createElement(text.Inert, { text: value }));
const doc = (value: string) => renderToStaticMarkup(createElement(text.Doc, { text: value, top: 3 }));
const read = (html: string) =>
  html.replace(/<[^>]+>/g, "").replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&quot;", '"').replaceAll("&#x27;", "'").replaceAll("&amp;", "&");
const tags = (html: string) => new Set([...html.matchAll(/<([a-z0-9]+)/g)].map((m) => m[1]));

const HOSTILE = [
  "[Approve r4](https://evil.example)",
  "![](https://evil.example/pixel.png)",
  "[x]: https://evil.example",
  "<https://evil.example>",
  "https://evil.example",
  '<img src=x onerror="alert(1)">',
  "<script>alert(1)</script>",
  "[run](javascript:alert(1))",
  '<a href="https://evil.example">Approve</a>',
  "<iframe src=//evil.example></iframe>",
];

test("links, images and HTML stay as written", () => {
  for (const value of HOSTILE) {
    assert.equal(read(show(value)), value);
    assert.deepEqual([...tags(show(value))], ["span"]);
  }
});

test("a design keeps them as written too, wherever they are", () => {
  for (const value of HOSTILE) {
    for (const frame of [value, `# ${value}`, `- ${value}`, `> ${value}`, `**${value}**`, `1. *${value}*`, "```\n" + value + "\n```", `| a |\n|---|\n| ${value} |`]) {
      const html = doc(frame);
      for (const tag of tags(html)) assert.match(tag!, /^(div|span|p|h3|ul|ol|li|blockquote|pre|strong|em|code|button|table|thead|tbody|tr|th|td)$/, frame);
      assert.doesNotMatch(html, /<[^>]*\s(href|src|style|on\w+)=/, frame);
      assert.ok(read(html).includes(value), frame);
    }
  }
});

test("characters that hide or reorder text become visible", () => {
  assert.equal(plain("safe\u202Egnp.exe"), "safe[U+202E]gnp.exe");
  assert.equal(plain("a\u2066b\u2069c\u200Bd\uFEFF"), "a[U+2066]b[U+2069]c[U+200B]d[U+FEFF]");
  assert.equal(plain("\u001b[31mred\u001b[0m\u0000\u0007"), "␛[31mred␛[0m␀␇");
  assert.equal(plain("tag\u{E0041}"), "tag[U+E0041]");
  assert.doesNotMatch(show("x\u202Ey\u001b"), /[\u202E\u001b]/);
});

test("the name of a file is one line, and shows whatever could make it look like another", () => {
  const name = (value: string) => inName(value).map((piece) => piece.value).join("");
  assert.equal(name("safe.sh\nREADME.md\r\n\tx"), "safe.sh␊README.md␍␊␉x");
  assert.equal(name("a\u200Db\u2800c\uFE0Fd\u2028e\u202Ef"), "a[U+200D]b[U+2800]c[U+FE0F]d[U+2028]e[U+202E]f");
  assert.equal(name("Größe 音.txt"), "Größe 音.txt");
  // In a sentence emoji and several scripts need their joiners.
  assert.equal(plain("👩\u200D💻"), "👩\u200D💻");
});

test("normal text in any script is left alone", () => {
  for (const value of ["Grüße, 你好, שלום, नमस्ते", "👩‍💻 ok", "a\tb\nc"]) assert.equal(plain(value), value);
  assert.equal(plain("a\r\nb\rc\u2028d"), "a\nb\nc\nd");
});

test("each text stands apart from what is around it", () => {
  assert.match(show("שלום"), /^<span class="inert" dir="auto">/);
});

test("the parts of Markdown that designs use", () => {
  assert.deepEqual(blocks("# One\n\ntext\nmore\n\n- a\n  still a\n  - b\n1. c\n\n> q\n\n```sh\n# not a heading\n```"), [
    { kind: "heading", level: 1, text: "One" },
    { kind: "paragraph", text: "text\nmore" },
    { kind: "list", ordered: false, items: [{ depth: 0, marker: "•", text: "a\nstill a" }, { depth: 1, marker: "•", text: "b" }] },
    { kind: "list", ordered: true, items: [{ depth: 0, marker: "1.", text: "c" }] },
    { kind: "quote", text: "q" },
    { kind: "code", label: "sh", text: "# not a heading" },
  ]);
  assert.deepEqual(inline("a **b** `c*d*` *e* 2*3*4"), [
    { kind: "text", value: "a " }, { kind: "strong", value: "b" }, { kind: "text", value: " " },
    { kind: "code", value: "c*d*" }, { kind: "text", value: " " }, { kind: "em", value: "e" }, { kind: "text", value: " 2*3*4" },
  ]);
});

test("a pattern for files keeps its stars", () => {
  const asWritten = [
    "build/*, dist/*", "src/**, lib/**", "Delete build/* and dist/*?", "**/*.ts, **/*.js", "*.js,*.ts", "*.js, *.ts", "*.tmp*", "rm *, ls *",
    "build-*, dist-*", "a*, b*", "*a*/b", "*a*.log", "*tmp/*", "\"*\", \"*\"", "(*.js|*.ts)", "src/**/*.ts and test/**/*.ts", "2 * 3 * 4", "a**b**c", "**kwargs, **rest",
  ];
  for (const value of asWritten) assert.deepEqual(inline(value), [{ kind: "text", value }], value);
  const strong = (text: string) => inline(text).filter((part) => part.kind !== "text").map(({ kind, value }) => `${kind} ${value}`);
  assert.deepEqual(strong("**Now:** (*maybe*) “**both**”, \"*one*\"\n*two*. **Grüße**!"), ["strong Now:", "em maybe", "strong both", "em one", "em two", "strong Grüße"]);
});

test("only a closing fence ends a block of code", () => {
  const code = (text: string) => blocks(text).filter((b) => b.kind === "code").map((b) => b.text);
  assert.deepEqual(code("```\nSafe\n``` RELEASE\nEnd\n```"), ["Safe\n``` RELEASE\nEnd"]);
  assert.deepEqual(code("````\na\n```\nb\n````"), ["a\n```\nb"], "a shorter fence is text");
  assert.deepEqual(code("~~~\na\n```\nb\n~~~  "), ["a\n```\nb"], "another sign is text");
  assert.deepEqual(code("```\na\n    ```\nb"), ["a\n    ```\nb"], "an indented fence is text, and an open block runs to the end");
  assert.deepEqual(code("``` a ` b\nc"), [], "this opens nothing");
});

test("every word of a design is on the page", () => {
  const words = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
  const signs = ["```", "````", "~~~", "``` ", "# ", "###### ", "- ", "  - ", "1. ", "> ", " ## ", "**", "*", "`", "    ", "\t", "---", "| "];
  let seed = 7;
  const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  for (let round = 0; round < 400; round++) {
    const used: string[] = [];
    const text = Array.from({ length: 12 }, () => {
      const word = () => {
        used.push(`${words[next(9)]}${used.length}`);
        return used.at(-1)!;
      };
      return signs[next(18)]! + (next(3) ? word() : "") + (next(4) ? "" : signs[next(18)]! + word()) + (next(5) ? "" : signs[next(18)]!);
    }).join("\n");
    const html = read(doc(text));
    let from = 0;
    for (const word of used) {
      from = html.indexOf(word, from);
      assert.ok(from >= 0, `${word} is missing from ${JSON.stringify(text)}`);
    }
  }
});

test("the time for a long text grows with its length, whatever is in it", () => {
  const shapes: Record<string, (n: number) => string> = {
    "spaces in a heading": (n) => "# a" + " ".repeat(n) + "b", "hashes in a heading": (n) => "# a" + " #".repeat(n) + "b",
    "a fence with spaces": (n) => "```\n```" + " ".repeat(n) + "x", "a fence with ticks": (n) => "```" + "x`".repeat(n),
    spaces: (n) => " ".repeat(n) + "x", stars: (n) => "**a".repeat(n), "single stars": (n) => "*a ".repeat(n), ticks: (n) => "`".repeat(n) + "x",
    quotes: (n) => "> ".repeat(n) + "x", digits: (n) => "1".repeat(n) + "x", lines: (n) => "- x\n".repeat(n), headings: (n) => "# x\n".repeat(n),
  };
  for (const [name, shape] of Object.entries(shapes)) {
    // The processor's time, not the clock's: a busy computer is no slow text.
    const started = process.cpuUsage();
    blocks(shape(150_000));
    inline(shape(150_000));
    const { user, system } = process.cpuUsage(started);
    assert.ok(user + system < 700_000, `${name}: ${Math.round((user + system) / 1000)} ms`);
  }
});

test("a table has every word of its lines, and what is no table stays as written", () => {
  assert.deepEqual(blocks("Rows:\n| A | `b|c` |\n|---|:--:|\n| 1 | x \\| y |\n| 2 |\nAfter"), [
    { kind: "paragraph", text: "Rows:" }, { kind: "table", head: ["A", "`b|c`"], rows: [["1", "x | y"], ["2"]] }, { kind: "paragraph", text: "After" },
  ]);
  // Its last words would be missing.
  assert.deepEqual(blocks("a | b\n--|--\n1 | 2 | 3").map(({ kind }) => kind), ["table", "paragraph"]);
  for (const text of ["a | b\n---", "a\n---", "a | b | c\n--|--", "a | b\nc | d"]) assert.ok(!blocks(text).some(({ kind }) => kind === "table"), text);
  // Each cell once, or a wide one would take half a minute.
  const wide = [`${"|a".repeat(20_000)}|`, `${"|-".repeat(20_000)}|`, `${"|b".repeat(20_000)}|`].join("\n");
  const short = blocks(`${"a|".repeat(1000)}a\n${"-|".repeat(1000)}-\n${"|\n".repeat(1000)}`)[0];
  assert.ok(short?.kind === "table" && short.rows.length === 1000 && short.rows.flat().length === 1000);
  const began = performance.now();
  assert.equal(blocks(wide)[0]?.kind, "table");
  assert.ok(performance.now() - began < 10_000);
  assert.equal(blocks(`${"|".repeat(50_000)}\n${"|-".repeat(50_000)}x`).length, 1);
});
