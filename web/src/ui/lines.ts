export interface DiffLine {
  kind: "same" | "added" | "removed";
  text: string;
}

const LIMIT = 4_000_000;

/** Compares two texts line by line. */
export function compare(before: string, after: string): DiffLine[] {
  const a = before.split("\n");
  const b = after.split("\n");
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) endA--, endB--;
  const same = (text: string): DiffLine => ({ kind: "same", text });
  const out = a.slice(0, start).map(same);
  const left = a.slice(start, endA);
  const right = b.slice(start, endB);
  const width = right.length + 1;
  if (left.length * right.length > LIMIT) {
    // Too much to line up in a browser. Showing all of both is still true.
    for (const text of left) out.push({ kind: "removed", text });
    for (const text of right) out.push({ kind: "added", text });
  } else {
    const common = new Uint32Array((left.length + 1) * width);
    for (let i = left.length - 1; i >= 0; i--) {
      for (let j = right.length - 1; j >= 0; j--) {
        common[i * width + j] = left[i] === right[j]
          ? common[(i + 1) * width + j + 1]! + 1
          : Math.max(common[(i + 1) * width + j]!, common[i * width + j + 1]!);
      }
    }
    for (let i = 0, j = 0; i < left.length || j < right.length; ) {
      if (i < left.length && j < right.length && left[i] === right[j]) out.push(same(left[i]!)), i++, j++;
      else if (j >= right.length || (i < left.length && common[(i + 1) * width + j]! >= common[i * width + j + 1]!)) {
        out.push({ kind: "removed", text: left[i++]! });
      } else out.push({ kind: "added", text: right[j++]! });
    }
  }
  return out.concat(a.slice(endA).map(same));
}

/** Which of these texts has most of the other one, by its lines. The first of several. */
export function closest(before: string, texts: string[]): number {
  const same = texts.map((text) => compare(before, text).filter(({ kind, text }) => kind === "same" && text.trim()).length);
  return same.indexOf(Math.max(...same));
}

export type Row = { kind: "line"; line: DiffLine } | { kind: "gap"; lines: number };

/** Hides long runs without a change, but keeps `around` lines and every heading above a change. */
export function condense(lines: DiffLine[], around = 2): Row[] {
  const keep = lines.map(() => false);
  let heading = -1;
  lines.forEach((line, i) => {
    if (/^#{1,6}\s/.test(line.text)) heading = i;
    if (line.kind === "same") return;
    if (heading >= 0) keep[heading] = true;
    for (let k = Math.max(0, i - around); k <= Math.min(lines.length - 1, i + around); k++) keep[k] = true;
  });
  const rows: Row[] = [];
  lines.forEach((line, i) => {
    if (keep[i]) return rows.push({ kind: "line", line });
    const last = rows.at(-1);
    if (last?.kind === "gap") last.lines++;
    else rows.push({ kind: "gap", lines: 1 });
  });
  return rows;
}
