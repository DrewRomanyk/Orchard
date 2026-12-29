// Guards nothing
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const WEB = fileURLToPath(new URL("../..", import.meta.url));
const CHECKED = [join(WEB, "src"), join(WEB, "components")];
const FILES = [join(WEB, "index.html")];

const DROPDOWN_TAG = /<(?:select|datalist|optgroup|option)(?=[\s/>])/gi;
const INPUT_TAG = /<input(?=[\s/>])/gi;
const NATIVE_PICKER_TYPE = /^(?:date|datetime-local|month|time|week)$/i;
const NATIVE_PICKER_LITERAL = /["'`](?:date|datetime-local|month|time|week)["'`]/i;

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
      if (ch === quote || (quote !== "`" && ch === "\n")) quote = undefined;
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

function skipQuoted(code: string, start: number): number {
  const quote = code[start]!;
  let i = start + 1;
  while (i < code.length) {
    const ch = code[i]!;
    if (ch === "\\") { i += 2; continue; }
    if (ch === quote) return i + 1;
    i++;
  }
  return i;
}

function skipTemplate(code: string, start: number): number {
  let i = start + 1;
  while (i < code.length) {
    const ch = code[i]!;
    if (ch === "\\") { i += 2; continue; }
    if (ch === "`") return i + 1;
    if (ch === "$" && code[i + 1] === "{") { i = skipBalanced(code, i + 1); continue; }
    i++;
  }
  return i;
}

function skipBalanced(code: string, start: number): number {
  let i = start + 1;
  let depth = 1;
  while (i < code.length && depth > 0) {
    const ch = code[i]!;
    if (ch === '"' || ch === "'") { i = skipQuoted(code, i); continue; }
    if (ch === "`") { i = skipTemplate(code, i); continue; }
    if (ch === "{") depth++;
    else if (ch === "}") depth--;
    i++;
  }
  return i;
}

/** Reads top-level attributes of a JSX or HTML `<input ...>` tag without stopping at `>` inside `{...}` or quotes. */
function inputAttributes(code: string, from: number): { name: string; raw?: string; index: number }[] {
  const attrs: { name: string; raw?: string; index: number }[] = [];
  let i = from;
  while (i < code.length) {
    while (i < code.length && /\s/.test(code[i]!)) i++;
    if (i >= code.length || code[i] === ">") break;
    if (code[i] === "/" && code[i + 1] === ">") break;
    if (code[i] === "{") { i = skipBalanced(code, i); continue; }
    const start = i;
    while (i < code.length && /[A-Za-z0-9_.:$-]/.test(code[i]!)) i++;
    if (i === start) { i++; continue; }
    const name = code.slice(start, i).toLowerCase();
    while (i < code.length && /\s/.test(code[i]!)) i++;
    if (code[i] !== "=") {
      attrs.push({ name, index: start });
      continue;
    }
    i++;
    while (i < code.length && /\s/.test(code[i]!)) i++;
    if (i >= code.length) break;
    const ch = code[i]!;
    let end: number;
    if (ch === '"' || ch === "'") end = skipQuoted(code, i);
    else if (ch === "{") end = skipBalanced(code, i);
    else {
      end = i;
      while (end < code.length && !/[\s/>]/.test(code[end]!)) end++;
    }
    attrs.push({ name, raw: code.slice(i, end), index: start });
    i = end;
  }
  return attrs;
}

function isNativePickerType(raw: string | undefined): boolean {
  if (!raw) return false;
  if (raw.startsWith("{")) return NATIVE_PICKER_LITERAL.test(raw);
  const unquoted = (raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'")) ? raw.slice(1, -1) : raw;
  return NATIVE_PICKER_TYPE.test(unquoted.trim());
}

/** Finds every plain HTML dropdown or native date/time picker in a source file. */
function findPlainDropdowns(source: string): { line: number; what: string; match: string }[] {
  const code = withoutComments(source);
  const lineAt = (index: number) => code.slice(0, index).split("\n").length;
  const hits: { line: number; what: string; match: string }[] = [];
  for (const found of code.matchAll(DROPDOWN_TAG)) {
    hits.push({ line: lineAt(found.index), what: "plain HTML dropdown tag", match: found[0] });
  }
  for (const found of code.matchAll(INPUT_TAG)) {
    for (const attr of inputAttributes(code, found.index + found[0].length)) {
      if (attr.name === "list" && attr.raw !== undefined) {
        hits.push({ line: lineAt(attr.index), what: "input bound to a datalist", match: `<input … list=${attr.raw}>` });
      } else if (attr.name === "type" && isNativePickerType(attr.raw)) {
        hits.push({ line: lineAt(attr.index), what: "native date or time picker", match: `<input … type=${attr.raw}>` });
      }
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
    `<input onChange={(e) => x} list="a" />`,
    `<input onChange={(e) => <span>{e.target.value}</span>} list={id} />`,
    `<input type="date" />`,
    `<input onChange={(e) => 1} type="date" />`,
    `<input {...props} onChange={(e) => { const ok = a > b; return ok; }} type="datetime-local" />`,
    `<input type='datetime-local' />`,
    `<input type={"time"} />`,
    `<input type={pick ? "date" : "text"} />`,
    `<input type="month" />`,
    `<input type="week" />`,
    `<input type=date>`,
  ]) {
    assert.ok(findPlainDropdowns(bad).length > 0, `expected to refuse: ${bad}`);
  }
  for (const good of [
    `// No <select> or <datalist> here.\n/* <option /> */`,
    `<OneOf id={id} label="Who may" value={who} onChange={set} options={[]} />`,
    `<List list={items} />`,
    `<input type="text" value="https://example.com" />`,
    `<input onChange={(e) => { const list = "a"; const type = "date"; return a > b; }} type="text" />`,
    `<input data-type="date" aria-label="time" />`,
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
