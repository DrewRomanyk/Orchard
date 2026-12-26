// What a text holds if it is JSON, so that the page can draw it as a card. Whoever draws one shows the text too.

export type Plain = string | number | boolean | null;
export type Value = { kind: "plain"; value: Plain } | { kind: "list"; all: Value[] } | { kind: "pairs"; all: [name: string, value: Value][] }
  /** Objects with the same names, one row for each. An empty cell is a name that one of them lacks. */
  | { kind: "table"; names: string[]; rows: (Value | undefined)[][] };

/** Longer ones stay text. Reading them would hold up the page. */
const LONGEST = 300_000;
/** A number with more digits than a page can hold would be drawn as another one. */
const TOO_EXACT = /(?<![\w".])-?\d[\d.]{15,}/;

export function valueIn(text: string): Value | undefined {
  const body = text.trim();
  if (!/^[[{]/.test(body) || body.length > LONGEST || TOO_EXACT.test(body)) return undefined;
  try {
    const value = valueOf(JSON.parse(body));
    return value.kind === "plain" || (value.kind !== "table" && !value.all.length) ? undefined : value;
  } catch {
    return undefined;
  }
}

function valueOf(json: unknown): Value {
  if (Array.isArray(json)) return tableOf(json) ?? { kind: "list", all: json.map(valueOf) };
  if (json !== null && typeof json === "object") return { kind: "pairs", all: Object.entries(json).map(([name, value]) => [name, valueOf(value)]) };
  return { kind: "plain", value: json as Plain };
}

/** Only for a list of equal things: most of the names stand in most of them. */
function tableOf(all: unknown[]): Value | undefined {
  const isObject = (one: unknown): one is Record<string, unknown> => one !== null && typeof one === "object" && !Array.isArray(one);
  if (all.length < 2 || !all.every(isObject)) return undefined;
  const names = [...new Set(all.flatMap((one) => Object.keys(one)))];
  const filled = all.reduce((sum, one) => sum + Object.keys(one).length, 0);
  if (!names.length || filled < 0.6 * names.length * all.length) return undefined;
  return { kind: "table", names, rows: all.map((one) => names.map((name) => (Object.hasOwn(one, name) ? valueOf(one[name]) : undefined))) };
}

/** Beyond this, comparing line by line would hold up the page. */
const MOST = 1_000_000;

/** What an edit changed, line by line, as a patch without its headers. */
export function patchOf(was: string | undefined, now: string | undefined): string {
  const [old, next] = [was, now].map((text) => (text ? text.replace(/\n$/, "").split("\n") : []));
  const [a, b] = [old!, next!];
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a.at(-1 - end) === b.at(-1 - end)) end++;
  const [gone, came] = [a.slice(start, a.length - end), b.slice(start, b.length - end)];
  const same = (lines: string[]) => lines.map((line) => ` ${line}`);
  return [...same(a.slice(0, start)), ...between(gone, came), ...same(a.slice(a.length - end))].join("\n");
}

function between(a: string[], b: string[]): string[] {
  const gone = (line: string) => `-${line}`;
  const came = (line: string) => `+${line}`;
  if (a.length * b.length > MOST) return [...a.map(gone), ...b.map(came)];
  // How many lines are the same from here on, for each pair of places.
  const width = b.length + 1;
  const alike = new Uint32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) alike[i * width + j] = a[i] === b[j] ? alike[(i + 1) * width + j + 1]! + 1 : Math.max(alike[(i + 1) * width + j]!, alike[i * width + j + 1]!);
  }
  const out: string[] = [];
  let [i, j] = [0, 0];
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { out.push(` ${a[i]}`); i++; j++; }
    else if (alike[(i + 1) * width + j]! >= alike[i * width + j + 1]!) out.push(gone(a[i++]!));
    else out.push(came(b[j++]!));
  }
  return [...out, ...a.slice(i).map(gone), ...b.slice(j).map(came)];
}
