// Guards nothing
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const WEB = fileURLToPath(new URL("../..", import.meta.url));
const CHECKED = [join(WEB, "src"), join(WEB, "components")];
const FILES = [join(WEB, "index.html")];

const FORBIDDEN: [name: string, pattern: RegExp][] = [
  ["plain HTML dropdown tag", /<(?:select|datalist|optgroup|option)(?=[\s/>])/gi],
  ["input bound to a datalist", /<input\b[^>]*\blist\s*=/gi],
  ["native date or time picker", /<input\b[^>]*\btype\s*=\s*(?:\{\s*)?["'`]?(?:date|datetime-local|month|time|week)\b/gi],
];

/** Replaces comments with spaces so line numbers stay intact while JSX and HTML stay untouched. */
function withoutComments(text: string): string {
  let out = "";
  let i = 0;
  let quote: string | undefined;
  while (i < text.length) {
    const ch = text[i]!;
    const next = text[i + 1];
    if (quote !== undefined) {
      out += ch;
      if (ch === "\\" && i + 1 < text.length) { out += text[i + 1]!; i += 2; continue; }
      if (ch === quote) quote = undefined;
      i++;
      continue;
    }
    if (ch === "/" && next === "/") {
      while (i < text.length && text[i] !== "\n") { out += " "; i++; }
      continue;
    }
    if (ch === "/" && next === "*") {
      out += "  ";
      i += 2;
      while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) {
        out += text[i] === "\n" ? "\n" : " ";
        i++;
      }
      if (i < text.length) { out += "  "; i += 2; }
      continue;
    }
    if (text.startsWith("<!--", i)) {
      out += "    ";
      i += 4;
      while (i < text.length && !text.startsWith("-->", i)) {
        out += text[i] === "\n" ? "\n" : " ";
        i++;
      }
      if (i < text.length) { out += "   "; i += 3; }
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") quote = ch;
    out += ch;
    i++;
  }
  return out;
}

/** Finds every plain HTML dropdown or native date/time picker in a source file. */
function findPlainDropdowns(source: string): { line: number; what: string; match: string }[] {
  const code = withoutComments(source);
  const hits: { line: number; what: string; match: string }[] = [];
  for (const [what, pattern] of FORBIDDEN) {
    for (const found of code.matchAll(pattern)) {
      const line = code.slice(0, found.index).split("\n").length;
      hits.push({ line, what, match: found[0] });
    }
  }
  return hits;
}

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (/\.(ts|tsx|html)$/.test(entry.name)) out.push(full);
  }
  return out;
}

test("the dropdown check catches every plain HTML dropdown and native date or time picker", () => {
  for (const bad of [
    `<select value={x}><option value="a">A</option></select>`,
    `<datalist id="d"><option value="a" /></datalist>`,
    `<optgroup label="g" />`,
    `<input list="choices" />`,
    `<input type="date" />`,
    `<input type='datetime-local' />`,
    `<input type={"time"} />`,
    `<input type="month" />`,
    `<input type="week" />`,
  ]) {
    assert.ok(findPlainDropdowns(bad).length > 0, `expected to refuse: ${bad}`);
  }
  for (const good of [
    `// No <select> or <datalist> here.\n/* <option /> */`,
    `<OneOf id={id} label="Who may" value={who} onChange={set} options={[]} />`,
    `<List list={items} />`,
    `<input type="text" value="https://example.com" />`,
    `<input type="color" value="#52606d" />`,
    `<input type="range" min={0} max={100} />`,
  ]) {
    assert.deepEqual(findPlainDropdowns(good), [], `expected to allow: ${good}`);
  }
});

test("web/ has no plain HTML dropdowns or native date or time pickers", () => {
  const files = [...FILES, ...CHECKED.flatMap((dir) => walk(dir))];
  assert.ok(files.length > 20, "expected to scan web source files");
  const hits = files.flatMap((file) =>
    findPlainDropdowns(readFileSync(file, "utf8")).map((hit) => `${relative(WEB, file)}:${hit.line} (${hit.what}: ${hit.match})`),
  );
  assert.deepEqual(hits, [], `Replace plain HTML dropdowns with Orchard's shared Choices/OneOf component:\n${hits.join("\n")}`);
});
