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
  return all.length > 1 && all.every((value, i) => Number.isFinite(value) && (i === 0 || value > all[i - 1]!)) ? all : undefined;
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
  // Adding up steps such as 0.1 would show 0.30000000000000004.
  return Array.from({ length: last - first + 1 }, (_, i) => Number(((first + i) * step).toPrecision(12)));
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
  const far = kind === "line" ? along(names) : undefined;
  const places = names.map((_, i) => (far ? (far[i]! - far[0]!) / (far.at(-1)! - far[0]!) : kind === "bar" ? (i + 0.5) / names.length : names.length === 1 ? 0.5 : i / (names.length - 1)));
  return { names, series, places, ticks: ticksFor(least, most, kind === "bar") };
}

const short = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });
const full = new Intl.NumberFormat("en", { maximumSignificantDigits: 6 });
export const sayNumber = (value: number): string => full.format(value);
/** All numbers of one axis in one style. */
export const sayTicks = (ticks: number[]): string[] => ticks.map((tick) => (ticks.some((one) => Math.abs(one) >= 10_000) ? short : full).format(tick));
