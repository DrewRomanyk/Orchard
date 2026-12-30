import { createJavaScriptRegexEngine } from "@shikijs/engine-javascript";
import { codeToTokensBase, createShikiPrimitiveAsync, getLastGrammarStateFromMap } from "@shikijs/primitive";
import { KINDS, type Language, type Parts } from "./colors.ts";

// Finds what each part of the code in a change is. It runs in a worker, and only there are its packages loaded.

const GRAMMARS = {
  rust: () => import("@shikijs/langs/rust"),
  typescript: () => import("@shikijs/langs/typescript"),
  tsx: () => import("@shikijs/langs/tsx"),
  css: () => import("@shikijs/langs/css"),
  json: () => import("@shikijs/langs/json"),
  markdown: () => import("@shikijs/langs/markdown"),
} satisfies Record<Language, unknown>;

/** The names that grammars give to what they find. The longest one that fits counts. */
const SCOPES: Record<(typeof KINDS)[number], string[]> = {
  plain: ["keyword.operator", "meta.template.expression", "punctuation"],
  comment: ["comment", "punctuation.definition.comment"],
  keyword: ["keyword", "keyword.operator.new", "keyword.operator.expression", "storage", "variable.language", "punctuation.definition.heading", "punctuation.definition.list"],
  string: ["string", "punctuation.definition.string", "markup.inline.raw", "markup.fenced_code"],
  value: ["constant", "support.constant", "keyword.other.unit"],
  name: ["entity.name", "entity.other.attribute-name", "support.function", "support.class", "support.type", "markup.heading", "markup.underline.link"],
};

// A theme can only name colors, so each kind has its number as one.
const color = (kind: number) => `#${String(kind).padStart(6, "0")}`;
const THEME = {
  name: "kinds", type: "light" as const, fg: color(0), bg: "#FFFFFF",
  settings: [{ settings: { foreground: color(0) } }, ...KINDS.map((kind, i) => ({ scope: SCOPES[kind], settings: { foreground: color(i) } }))],
};

type State = ReturnType<typeof getLastGrammarStateFromMap>;

/** What probably stands above a piece of a file that begins with this line. Without it a key in the middle of an object would be a string, and a property a selector. */
const ABOVE: Partial<Record<Language, (first: string) => string | undefined>> = {
  json: (first) => (/^\s/.test(first) ? '{"":'.repeat(20) + "{" : undefined),
  css: (first) => (/^\s+[\w-]+\s*:[^{]*$/.test(first) ? "a {" : undefined),
};

/**
 * Beyond this a line is no code that somebody reads. The time for a line has no limit here: by itself Shiki leaves out the rest after half a
 * second, which the first line can take on a slow computer. The page stops what takes far too long.
 */
const LONGEST_LINE = 2000;
const AT_ONCE = 25;
/** So many parts are drawn for each line, and what some lines leave is there for others. Each costs the page time, and a stranger can put one into every sign. */
const EACH = 24, SAVED = 600;

const load = async (language: Language) => createShikiPrimitiveAsync({ themes: [THEME], langs: [GRAMMARS[language]()], engine: createJavaScriptRegexEngine({ forgiving: true }) });
const loaded = new Map<Language, ReturnType<typeof load>>();

/**
 * The parts of each line of a change, with its sign, some lines at a time. What was there before and what is there now are two
 * texts, so a comment or a string that opens in one of them never colors the other one. Each piece of the file begins anew.
 */
export async function* partsOf(language: Language, lines: string[]): AsyncGenerator<Parts[]> {
  if (!loaded.has(language)) loaded.set(language, load(language));
  const shiki = await loaded.get(language)!;
  const read = (code: string[], grammarState: State) => {
    const tokens = codeToTokensBase(shiki, code.join("\n"), { lang: language, theme: "kinds", tokenizeMaxLineLength: LONGEST_LINE, tokenizeTimeLimit: 0, ...(grammarState && { grammarState }) });
    return { state: getLastGrammarStateFromMap(tokens), parts: tokens.map((line) => together([[1, 0], ...line.map(({ content, color }) => [content.length, Number(color?.slice(1)) || 0] as const)])) };
  };
  const above = (from: number) => {
    const first = lines.slice(from, from + AT_ONCE).find((line) => /^[-+ ].*\S/.test(line))?.slice(1) ?? "";
    const code = ABOVE[language]?.(first);
    return code === undefined ? undefined : read([code], undefined).state;
  };
  let before = above(0), now = before;
  let left = SAVED;
  for (let from = 0, to = 0; from < lines.length; from = to) {
    if (lines[from]!.startsWith("@@")) before = now = above(from + 1);
    while (to < lines.length && to < from + AT_ONCE && (to === from || !lines[to]!.startsWith("@@"))) to++;
    const out: Parts[] = Array.from({ length: to - from }, () => []);
    const side = (leaves: string, state: State) => {
      const at = out.flatMap((_, i) => (/^[-+ ]/.test(lines[from + i]!) && !lines[from + i]!.startsWith(leaves) ? [i] : []));
      if (!at.length) return state;
      // Another sign for the end of a line would make the lengths differ from the text.
      const its = read(at.map((i) => lines[from + i]!.slice(1).replaceAll("\r", " ")), state);
      at.forEach((i, n) => { out[i] = its.parts[n]!; });
      return its.state;
    };
    // What stands in both gets its colors from the text as it is now, which comes second.
    before = side("+", before);
    now = side("-", now);
    yield out.map((parts) => {
      left = Math.min(SAVED, left + EACH);
      const drawn = parts.slice(0, 2 * left);
      left -= drawn.length / 2;
      return drawn;
    });
  }
}

/** Neighbors of one kind are one part. */
function together(all: (readonly [length: number, kind: number])[]): Parts {
  const out: number[] = [];
  for (const [length, kind] of all) {
    if (out.length && out.at(-1) === kind) out[out.length - 2]! += length;
    else out.push(length, kind);
  }
  return out;
}
