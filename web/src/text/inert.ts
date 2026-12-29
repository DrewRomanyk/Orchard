// Text from agents, repositories and other people. It is only ever turned into text nodes:
// nothing here can produce a link, an image or markup. An address only becomes a chip if Orchard knows what stands there.

export type Piece =
  | { kind: "text"; value: string }
  /** A character that would otherwise be invisible, or reorder or hide what surrounds it. */
  | { kind: "mark"; value: string; name: string };

// Joiners (U+200C, U+200D) stay, because emoji and several scripts need them.
const HIDDEN = new RegExp(
  "[\\u0000-\\u0008\\u000B-\\u001F\\u007F-\\u009F" + // controls, except tab and newline
    "\\u00AD\\u034F\\u061C\\u115F\\u1160\\u17B4\\u17B5\\u180E" +
    "\\u200B\\u200E\\u200F\\u202A-\\u202E\\u2060-\\u206F" + // zero width and direction
    "\\u3164\\uFEFF\\uFFA0\\uFFF9-\\uFFFB\\u{E0000}-\\u{E0FFF}]",
  "gu",
);

/**
 * What could make one name look like two, or like another one. Nobody needs a joiner to tell two files apart, and a
 * stranger can choose what a file is called.
 */
const IN_NAMES = new RegExp(`${HIDDEN.source.slice(0, -1)}\\t\\n\\u200C\\u200D\\u2028\\u2029\\u2800\\uFE00-\\uFE0F]`, "gu");

function name(char: string): string {
  const code = char.codePointAt(0) ?? 0;
  return "U+" + code.toString(16).toUpperCase().padStart(4, "0");
}

function symbol(char: string): string {
  const code = char.codePointAt(0) ?? 0;
  if (code < 0x20) return String.fromCodePoint(0x2400 + code);
  if (code === 0x7f) return "\u2421";
  return `[${name(char)}]`;
}

function normalize(text: string): string {
  return text.replace(/\r\n?|[\u2028\u2029]/g, "\n");
}

export const pieces = (text: string): Piece[] => cut(normalize(text), HIDDEN);

/** For a name that stands on one line, such as that of a file. Also a line break is a character that one sees. */
export const inName = (text: string): Piece[] => cut(text, IN_NAMES);

function cut(source: string, hidden: RegExp): Piece[] {
  const found: Piece[] = [];
  let from = 0;
  for (const match of source.matchAll(hidden)) {
    if (match.index > from) found.push({ kind: "text", value: source.slice(from, match.index) });
    found.push({ kind: "mark", value: symbol(match[0]), name: name(match[0]) });
    from = match.index + match[0].length;
  }
  if (from < source.length) found.push({ kind: "text", value: source.slice(from) });
  return found;
}

/** The same as one string, for places that hold no elements, such as the page title. */
export function plain(text: string): string {
  return pieces(text).map((p) => p.value).join("");
}

/** The same without those characters. */
export function seen(text: string): string {
  return pieces(text).filter((p) => p.kind === "text").map((p) => p.value).join("");
}

/** An address in a text, with the words that its author gave it in Markdown. `raw` is all of it as it was written. */
export interface Address { url: string; label?: string; raw: string }

const ADDRESS = (() => {
  const any = String.raw`https?:\/\/[^\s<>"\u0000-\u001f`;
  return new RegExp(String.raw`(?<!!)\[([^\[\]\n]*)\]\((${any}()]+)\)|<(${any}]+)>|(?<![\p{L}\p{N}])${any}]+`, "gu");
})();

/** Without the signs that end a sentence. Sign by sign, because an expression for it looks again from each of a long row of them. */
function trimmed(address: string, ends: string): string {
  let to = address.length;
  while (to > 0 && ends.includes(address[to - 1]!)) to--;
  return address.slice(0, to);
}
const ENDS = ".,;:!?'*]}";

/** The addresses in a text and what stands between them. Whoever draws them decides whether one is more than text. */
export function addresses(text: string): (string | Address)[] {
  const out: (string | Address)[] = [];
  let from = 0;
  for (const m of text.matchAll(ADDRESS)) {
    let [raw, label] = m;
    if (m[2] === undefined && m[3] === undefined) {
      // What ends the sentence is no part of it.
      raw = trimmed(raw, ENDS);
      if (raw.endsWith(")") && !raw.includes("(")) raw = trimmed(raw, ENDS + ")");
    }
    if (m.index > from) out.push(text.slice(from, m.index));
    out.push({ url: m[2] ?? m[3] ?? raw, ...(label && { label }), raw });
    from = m.index + raw.length;
  }
  if (from < text.length) out.push(text.slice(from));
  return out;
}

export type Inline = { kind: "text" | "strong" | "em" | "code"; value: string };

export type Block =
  | { kind: "heading"; level: number; text: string }
  | { kind: "paragraph"; text: string }
  /** `label` is whatever stood behind the opening fence. */
  | { kind: "code"; label: string; text: string }
  | { kind: "quote"; text: string }
  /** No row has more cells than the head. A shorter one stays so: filled up, a small text could become millions of cells. */
  | { kind: "table"; head: string[]; rows: string[][] }
  | { kind: "list"; ordered: boolean; items: { depth: number; marker: string; text: string }[] };

/**
 * The small part of Markdown that agents use: headings, lists, quotes, code, tables and emphasis.
 * Links, images and HTML stay exactly as written, and every word of the source is in the
 * result. Each line is looked at once, so a long text takes no longer than its length.
 */
export function blocks(text: string): Block[] {
  const lines = normalize(text).split("\n");
  const out: Block[] = [];
  let paragraph: string[] = [];
  const flush = () => {
    if (paragraph.length) out.push({ kind: "paragraph", text: paragraph.join("\n") });
    paragraph = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    const [, fence, label = ""] = /^ {0,3}(`{3,}(?!.*`)|~{3,})(.*)$/.exec(line) ?? [];
    if (fence) {
      flush();
      const body: string[] = [];
      while (++i < lines.length && !closes(lines[i]!, fence)) body.push(lines[i]!);
      out.push({ kind: "code", label: label.trim(), text: body.join("\n") });
      continue;
    }
    const head = line.includes("|") && RULE.test(lines[i + 1] ?? "") ? cells(line) : [];
    if (head.length && head.length === cells(lines[i + 1]!).length) {
      flush();
      const rows: string[][] = [];
      // A row with more cells than the head is none, or its last words would be missing.
      for (i++; lines[i + 1]?.includes("|"); i++) {
        const row = cells(lines[i + 1]!);
        if (row.length > head.length) break;
        rows.push(row);
      }
      out.push({ kind: "table", head, rows });
      continue;
    }
    const heading = /^(#{1,6})[ \t]+(.*)$/.exec(line);
    if (heading) {
      flush();
      out.push({ kind: "heading", level: heading[1]!.length, text: heading[2]!.trimEnd() });
      continue;
    }
    const item = /^([ \t]*)([-*+]|\d{1,9}[.)])[ \t]+(.*)$/.exec(line);
    if (item) {
      flush();
      const ordered = /\d/.test(item[2]!);
      const depth = Math.min(3, Math.floor(item[1]!.replaceAll("\t", "  ").length / 2));
      const entry = { depth, marker: ordered ? item[2]! : "•", text: item[3]! };
      const last = out.at(-1);
      if (last?.kind === "list" && (last.ordered === ordered || depth > 0)) last.items.push(entry);
      else out.push({ kind: "list", ordered, items: [entry] });
      continue;
    }
    const last = out.at(-1);
    if (last?.kind === "list" && !paragraph.length && /^[ \t]+\S/.test(line)) {
      last.items.at(-1)!.text += "\n" + line.trim();
      continue;
    }
    if (/^>/.test(line)) {
      flush();
      const quoted = line.replace(/^> ?/, "");
      if (last?.kind === "quote" && /^>/.test(lines[i - 1] ?? "")) last.text += "\n" + quoted;
      else out.push({ kind: "quote", text: quoted });
      continue;
    }
    if (line.trim()) paragraph.push(line);
    else flush();
  }
  flush();
  return out;
}

/** The line below the head of a table. */
const RULE = /^ {0,3}(?=.*\|)\|?[ \t]*:?-+:?[ \t]*(\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;

/** What stands between the bars. One after a backslash, or in code, belongs to the words. */
function cells(line: string): string[] {
  const row = line.trim().replace(/^\|/, "").replace(/(?<!\\)\|$/, "");
  const out = [""];
  let inCode = false;
  for (let i = 0; i < row.length; i++) {
    const char = row[i]!;
    if (char === "`") inCode = !inCode;
    if (char === "\\" && row[i + 1] === "|") out[out.length - 1] += row[++i]!;
    else if (char === "|" && !inCode) out.push("");
    else out[out.length - 1] += char;
  }
  // A sign that opens no code would swallow all bars after it.
  return (inCode ? row.split("|") : out).map((cell) => cell.trim());
}

/** Only the same sign, at least as often and with nothing after it, ends a block of code. */
function closes(line: string, fence: string): boolean {
  const end = /^ {0,3}(`+|~+)[ \t]*$/.exec(line)?.[1];
  return end !== undefined && end[0] === fence[0] && end.length >= fence.length;
}

/**
 * Code, `**strong**` and `*emphasis*`. A star is drawn as a star wherever it may belong to a pattern for files, such as
 * `build/*, dist/*` or `*.js,*.ts`: it opens something only at the start, after a space or after an opening sign, and
 * only before what a word can begin with.
 */
const INLINE = (() => {
  const opens = String.raw`(?<=^|[\s(\[{“‘„«—–]|["'](?!\*+["']))`;
  const first = String.raw`(?![\s*.,;:!?/\\|)\]}])`;
  const last = String.raw`(?<=[^\s/\\])`;
  const closes = String.raw`(?![\p{L}\p{N}_*/\\]|\.[\p{L}\p{N}_*])`;
  const between = (stars: string) => `${opens}${stars}${first}([^*\\n]+?)${last}${stars}${closes}`;
  return new RegExp(`\`([^\`\\n]+)\`|${between("\\*\\*")}|${between("\\*")}`, "gu");
})();

export function inline(text: string): Inline[] {
  const out: Inline[] = [];
  let from = 0;
  for (const m of text.matchAll(INLINE)) {
    if (m.index > from) out.push({ kind: "text", value: text.slice(from, m.index) });
    if (m[1] !== undefined) out.push({ kind: "code", value: m[1] });
    else if (m[2] !== undefined) out.push({ kind: "strong", value: m[2] });
    else out.push({ kind: "em", value: m[3]! });
    from = m.index + m[0].length;
  }
  if (from < text.length) out.push({ kind: "text", value: text.slice(from) });
  return out;
}
