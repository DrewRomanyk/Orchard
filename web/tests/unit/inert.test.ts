import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ViteDevServer } from "vite";
import { blocks, inline, plain } from "../../src/text/inert.ts";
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
    for (const frame of [value, `# ${value}`, `- ${value}`, `> ${value}`, `**${value}**`, `1. *${value}*`, "```\n" + value + "\n```"]) {
      const html = doc(frame);
      for (const tag of tags(html)) assert.match(tag!, /^(div|span|p|h3|ul|ol|li|blockquote|pre|strong|em|code)$/, frame);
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
    { kind: "code", text: "# not a heading" },
  ]);
  assert.deepEqual(inline("a **b** `c*d*` *e* 2*3*4"), [
    { kind: "text", value: "a " }, { kind: "strong", value: "b" }, { kind: "text", value: " " },
    { kind: "code", value: "c*d*" }, { kind: "text", value: " " }, { kind: "em", value: "e" }, { kind: "text", value: " 2*3*4" },
  ]);
});

test("long and broken input finishes quickly and loses nothing", () => {
  const started = Date.now();
  for (const value of ["*".repeat(50_000), "`".repeat(50_001), "**a".repeat(20_000), "[".repeat(50_000), " ".repeat(50_000) + "x", "# " + "#".repeat(50_000) + "x"]) {
    assert.equal(inline(value).map((p) => p.value).join("").length > 0, true);
    blocks(value);
  }
  assert.ok(Date.now() - started < 2000, `${Date.now() - started} ms`);
});
