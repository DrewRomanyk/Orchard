import type { Chart } from "../api/types.ts";

/**
 * The rows of a CSV, the names of its columns first, or nothing if it is no table. The Host reads it in the same way
 * before it keeps the file, and both follow `contracts/worker-tools/tables.json`.
 */
export function rowsOf(text: string): string[][] | undefined {
  const rows: string[][] = [];
  let [row, cell, quoted]: [string[], string, boolean] = [[], "", false];
  const all = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < all.length; i++) {
    const sign = all[i]!;
    if (quoted && sign === '"' && all[i + 1] === '"') { cell += '"'; i++; }
    else if (quoted && sign === '"') quoted = false;
    else if (quoted) cell += sign;
    else if (sign === '"' && cell === "") quoted = true;
    else if (sign === "," || sign === "\n") {
      row.push(cell);
      cell = "";
      if (sign === "\n") { rows.push(row); row = []; }
    } else if (sign !== "\r" || all[i + 1] !== "\n") cell += sign;
  }
  if (quoted) return undefined;
  if (cell !== "" || row.length) rows.push([...row, cell]);
  const full = rows.filter((one) => one.length > 1 || one[0] !== "");
  return full.length > 1 && full.every((one) => one.length === full[0]!.length) ? full : undefined;
}

export interface Series { name: string; before: boolean; values: (number | undefined)[] }
export interface Drawing {
  names: string[];
  series: Series[];
  /** From 0 to 1, where each row stands. */
  places: number[];
  /** From low to high, the first and the last are the ends of the axis. */
  ticks: number[];
}

/** A number or a day of each row, if all have one and they go up. Then the distance between two rows means something. */
function along(names: string[]): number[] | undefined {
  const of = (name: string) => (/^\d{4}-\d\d(-\d\d|$)/.test(name) ? Date.parse(name) : name.trim() === "" ? NaN : Number(name));
  const all = names.map(of);
  return all.length > 1 && all.every((value, i) => Number.isFinite(value) && (i === 0 || value > all[i - 1]!)) && Number.isFinite(all.at(-1)! - all[0]!) ? all : undefined;
}

/** Round numbers around everything that is drawn. Bars begin at zero, or their lengths would lie. */
export function ticksFor(least: number, most: number, fromZero: boolean): number[] {
  const near = !fromZero && most - least < Math.abs(most) / 4;
  let [low, high] = near ? [least, most] : [Math.min(0, least), Math.max(0, most)];
  if (low === high) [low, high] = low === 0 ? [0, 1] : [low - Math.abs(low) / 10, high + Math.abs(high) / 10];
  const rough = (high - low) / 4;
  const ten = 10 ** Math.floor(Math.log10(rough));
  const step = ten * [1, 2, 2.5, 5, 10].find((each) => each * ten >= rough * 0.999)!;
  const first = Math.floor(low / step + 1e-9);
  const last = Math.ceil(high / step - 1e-9);
  // Two large numbers close together have no round ones around them that a computer can tell apart.
  if (!(last - first < 20)) return [low, high];
  // Adding up steps such as 0.1 would show 0.30000000000000004.
  const ticks = Array.from({ length: last - first + 1 }, (_, i) => Number(((first + i) * step).toPrecision(12)));
  return ticks.every((tick, i) => i === 0 || tick > ticks[i - 1]!) && ticks[0]! <= low + step / 1000 && ticks.at(-1)! >= high - step / 1000 ? ticks : [low, high];
}

/** Finer than this nobody sees where something stands, also on a phone with three points for each pixel. Half as wide as the thinnest bar, so that the highest ones leave no gap. */
const FINE = 0.25;

/**
 * The rows that have to be drawn so that a chart looks as if every row was: a table can have a thousand rows for each pixel, and a browser
 * takes seconds for as many bars. Of the rows at one place these are the first, the last, the lowest and the highest. In a line, each piece
 * between two gaps counts for itself, and goes only if others cover it. `x` goes up from row to row. `x` and `y` are in pixels.
 */
export function rowsToDraw(kind: Chart["kind"], values: (number | undefined)[], x: (n: number) => number, y: (value: number) => number): number[] {
  const kept: number[] = [];
  const at = (n: number) => Math.floor(x(n) / FINE);
  for (let from = 0, to = 0; from < values.length; from = to) {
    const place = at(from);
    to++;
    while (to < values.length && at(to) === place) to++;
    const pieces: Piece[] = [];
    let piece: Piece | undefined;
    for (let n = from; n < to; n++) {
      const value = values[n];
      if (value === undefined) {
        if (kind === "line") piece = undefined;
      } else if (!piece) pieces.push(piece = { first: n, last: n, low: n, high: n });
      else {
        piece.last = n;
        if (value < values[piece.low]!) piece.low = n;
        if (value > values[piece.high]!) piece.high = n;
      }
    }
    // A row that stands alone has a sign wider than a line, so only another one hides it.
    const [byLines, bySigns] = [new Set<number>(), new Set<number>()];
    pieces.forEach((one, i) => {
      const covered = isAlone(values, one.first) ? bySigns : byLines;
      const [top, bottom] = [Math.floor(y(values[one.high]!) / FINE), Math.floor(y(values[one.low]!) / FINE)];
      // The line goes on from the last to the next place, which can be far away.
      let isSeen = i === pieces.length - 1;
      for (let spot = top; spot <= bottom && !isSeen; spot++) isSeen = !covered.has(spot);
      if (!isSeen) return;
      for (let spot = top; spot <= bottom; spot++) covered.add(spot);
      kept.push(...new Set([one.first, one.low, one.high, one.last].sort((a, b) => a - b)));
    });
  }
  return kept;
}
/** Between two gaps. A line would not show it, so it has a sign of its own. */
export const isAlone = (values: (number | undefined)[], n: number) => values[n - 1] === undefined && values[n + 1] === undefined;

/** Rows without a gap between them, by their numbers. */
interface Piece { first: number; last: number; low: number; high: number }

/** The way of a line through these rows. It ends at a gap in the table, also if that lies between two of them. */
export function wayThrough(rows: number[], values: (number | undefined)[], x: (n: number) => number, y: (value: number) => number): string {
  let gap = -1;
  return rows.map((n, i) => {
    const before = rows[i - 1] ?? -1;
    for (let between = before + 1; between < n; between++) if (values[between] === undefined) gap = between;
    return `${i > 0 && gap < before ? "L" : "M"}${x(n)} ${y(values[n]!)}`;
  }).join("");
}

/** What a chart shows of its table. Nothing if a column is missing, and then the table alone says it. */
export function drawing([head, ...rows]: string[][], { kind, x, y, before }: Chart): Drawing | undefined {
  const at = (name: string) => head!.indexOf(name);
  if ([x, ...y].some((name) => at(name) < 0)) return undefined;
  const names = rows.map((row) => row[at(x)]!);
  const series = y.map((name) => ({
    name, before: name === before,
    values: rows.map((row) => { const cell = row[at(name)]!.trim(); const value = Number(cell); return cell !== "" && Number.isFinite(value) ? value : undefined; }),
  }));
  const all = series.flatMap(({ values }) => values).filter((value) => value !== undefined);
  if (!all.length) return undefined;
  const [least, most] = all.reduce(([low, high], value) => [Math.min(low, value), Math.max(high, value)], [Infinity, -Infinity]);
  const ticks = ticksFor(least, most, kind === "bar");
  // No number says how far apart the ends are, so nothing has a place between them.
  if (!Number.isFinite(ticks.at(-1)! - ticks[0]!)) return undefined;
  const far = kind === "line" ? along(names) : undefined;
  const places = names.map((_, i) => (far ? (far[i]! - far[0]!) / (far.at(-1)! - far[0]!) : kind === "bar" ? (i + 0.5) / names.length : names.length === 1 ? 0.5 : i / (names.length - 1)));
  return { names, series, places, ticks };
}
