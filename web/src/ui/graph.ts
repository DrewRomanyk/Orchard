// Draws what waits for what, from left to right. It knows nothing of tasks: names go in, places come out.

export interface Tie {
  /** What has to come first, and what waits for it. */
  from: string;
  to: string;
  /** This one says something of its own, so it stays although a longer way says that one waits for the other. */
  own?: boolean;
}

export interface Placed<T extends Tie> {
  /** From left to right. `y` is the middle of a card. */
  columns: { id: string; y: number }[][];
  lines: { tie: T; path: string; /** Where a word about it has room. */ x: number; y: number }[];
  width: number;
  height: number;
}

export interface Sizes { width: number; height: number; /** Between two columns, and between two cards. */ across: number; down: number }

export interface Drawing<T extends Tie> {
  /** Each holds what hangs together, the largest first. */
  parts: Placed<T>[];
  /** What nothing here waits for, and what waits for nothing here. */
  loose: string[];
}

/** Leaves out what would close a circle. The Host allows none, and a page must not hang on one. */
function withoutCircles<T extends Tie>(ids: string[], ties: T[]): T[] {
  const next = Map.groupBy(ties, (tie) => tie.from);
  const seen = new Map<string, "open" | "done">();
  const bad = new Set<T>();
  for (const root of ids) {
    if (seen.has(root)) continue;
    seen.set(root, "open");
    const way = [{ id: root, at: 0 }];
    while (way.length) {
      const top = way.at(-1)!;
      const tie = next.get(top.id)?.[top.at++];
      if (!tie) {
        seen.set(top.id, "done");
        way.pop();
      } else if (seen.get(tie.to) === "open") bad.add(tie);
      else if (!seen.has(tie.to)) {
        seen.set(tie.to, "open");
        way.push({ id: tie.to, at: 0 });
      }
    }
  }
  return ties.filter((tie) => !bad.has(tie));
}

/** The first come first. `ties` have no circle. */
function inOrder(ids: string[], ties: Tie[]): string[] {
  const left = new Map(ids.map((id) => [id, 0]));
  for (const { to } of ties) left.set(to, left.get(to)! + 1);
  const next = Map.groupBy(ties, (tie) => tie.from);
  const order = ids.filter((id) => left.get(id) === 0);
  for (const id of order) {
    for (const { to } of next.get(id) ?? []) {
      left.set(to, left.get(to)! - 1);
      if (left.get(to) === 0) order.push(to);
    }
  }
  return order;
}

/** A line that a longer way already says would only cross others. */
function needed<T extends Tie>(order: string[], ties: T[]): T[] {
  const next = Map.groupBy(ties, (tie) => tie.from);
  const after = new Map<string, Set<string>>();
  for (const id of order.toReversed()) {
    const all = new Set<string>();
    for (const { to } of next.get(id) ?? []) {
      all.add(to);
      for (const far of after.get(to)!) all.add(far);
    }
    after.set(id, all);
  }
  return ties.filter((tie) => tie.own || !next.get(tie.from)!.some(({ to }) => to !== tie.to && after.get(to)!.has(tie.to)));
}

/** As near to where each one wants to be as their order and their room allow. */
export function settle(wants: number[], room: number[]): number[] {
  // Without the room above each one, all of them only have to go up, and those that would not share a mean.
  const above: number[] = [];
  wants.forEach((_, i) => above.push(i ? above[i - 1]! + (room[i - 1]! + room[i]!) / 2 : 0));
  const pools: { sum: number; n: number }[] = [];
  wants.forEach((want, i) => {
    pools.push({ sum: want - above[i]!, n: 1 });
    while (pools.length > 1 && pools.at(-2)!.sum / pools.at(-2)!.n > pools.at(-1)!.sum / pools.at(-1)!.n) {
      const last = pools.pop()!;
      pools.at(-1)!.sum += last.sum;
      pools.at(-1)!.n += last.n;
    }
  });
  return pools.flatMap(({ sum, n }) => Array<number>(n).fill(sum / n)).map((y, i) => y + above[i]!);
}

const mean = (all: number[]) => all.reduce((sum, one) => sum + one, 0) / all.length;

/** A card, or a bend of a line that passes a column. */
interface Spot { key: string; id?: string; column: number; y: number; from: Spot[]; to: Spot[] }

function place<T extends Tie>(ids: string[], all: T[], sizes: Sizes): Placed<T> {
  const order = inOrder(ids, all);
  const ties = needed(order, all);
  const next = Map.groupBy(ties, (tie) => tie.from);
  const before = Map.groupBy(ties, (tie) => tie.to);
  const column = new Map<string, number>();
  for (const id of order) column.set(id, Math.max(-1, ...(before.get(id) ?? []).map((tie) => column.get(tie.from)!)) + 1);
  // What waits for nothing stands right before what waits for it, so its lines stay short.
  for (const id of order) {
    if (!before.has(id)) column.set(id, Math.min(...next.get(id)!.map((tie) => column.get(tie.to)!)) - 1);
  }
  const spots = new Map(ids.map((id): [string, Spot] => [id, { key: id, id, column: column.get(id)!, y: 0, from: [], to: [] }]));
  const columns: Spot[][] = Array.from({ length: Math.max(...column.values()) + 1 }, () => []);
  for (const spot of spots.values()) columns[spot.column]!.push(spot);
  const ways = ties.map((tie, n) => {
    const way = [spots.get(tie.from)!];
    const end = spots.get(tie.to)!;
    for (let at = way[0]!.column + 1; at < end.column; at++) {
      const bend: Spot = { key: `${n} ${at}`, column: at, y: 0, from: [], to: [] };
      columns[at]!.push(bend);
      way.push(bend);
    }
    way.push(end);
    way.slice(1).forEach((spot, i) => {
      spot.from.push(way[i]!);
      way[i]!.to.push(spot);
    });
    return { tie, way };
  });
  const room = (spot: Spot) => (spot.id === undefined ? sizes.down : sizes.height + sizes.down);
  const stand = (some: Spot[], wants: number[]) => settle(wants, some.map(room)).forEach((y, i) => { some[i]!.y = y; });
  for (const some of columns) stand(some, some.map(() => 0));
  // Each column in turn goes to where its neighbours are, there and back, until the lines cross little and run flat.
  for (let round = 0; round < 12; round++) {
    const back = round % 2 === 1;
    for (const some of back ? columns.toReversed() : columns) {
      const wish = (spot: Spot) => {
        const near = round >= 8 ? [...spot.from, ...spot.to] : back ? spot.to : spot.from;
        return near.length ? mean(near.map(({ y }) => y)) : spot.y;
      };
      const wants = new Map(some.map((spot) => [spot, wish(spot)]));
      if (round < 8) some.sort((a, b) => wants.get(a)! - wants.get(b)!);
      stand(some, some.map((spot) => wants.get(spot)!));
    }
  }
  const cards = [...spots.values()];
  const top = Math.min(...cards.map(({ y }) => y - sizes.height / 2), ...columns.flat().map(({ y }) => y));
  for (const some of columns) for (const spot of some) spot.y = Math.round(spot.y - top);
  const left = (at: number) => at * (sizes.width + sizes.across);
  const lines = ways.map(({ tie, way }) => {
    let path = `M${left(way[0]!.column) + sizes.width} ${way[0]!.y}`;
    way.slice(1).forEach((spot, i) => {
      const [x1, x2] = [left(way[i]!.column) + sizes.width, left(spot.column)];
      const half = (x1 + x2) / 2;
      path += `C${half} ${way[i]!.y} ${half} ${spot.y} ${x2 - (spot.id === undefined ? 0 : 3)} ${spot.y}`;
      if (spot.id === undefined) path += `H${x2 + sizes.width}`;
    });
    const end = way.at(-1)!;
    return { tie, path, x: left(end.column) - sizes.across / 2, y: Math.round((way.at(-2)!.y + end.y) / 2) };
  });
  return {
    columns: columns.map((some) => some.flatMap(({ id, y }) => (id === undefined ? [] : [{ id, y }]))),
    lines,
    width: left(columns.length) - sizes.across,
    height: Math.max(...cards.map(({ y }) => y + sizes.height / 2), ...columns.flat().map(({ y }) => y)),
  };
}

/** `ids` in the order that one should see them where nothing else says so. A tie to something else is left out. */
export function draw<T extends Tie>(ids: string[], all: T[], sizes: Sizes): Drawing<T> {
  const known = new Set(ids);
  const ties = withoutCircles(ids, all.filter(({ from, to }) => from !== to && known.has(from) && known.has(to)));
  const near = new Map<string, string[]>();
  for (const { from, to } of ties) {
    near.set(from, [...(near.get(from) ?? []), to]);
    near.set(to, [...(near.get(to) ?? []), from]);
  }
  const part = new Map<string, string>();
  for (const root of ids) {
    if (part.has(root)) continue;
    part.set(root, root);
    const way = [root];
    for (const id of way) for (const other of near.get(id) ?? []) if (!part.has(other)) { part.set(other, root); way.push(other); }
  }
  const groups = [...Map.groupBy(ids, (id) => part.get(id)!).values()];
  return {
    parts: groups.filter((some) => some.length > 1).sort((a, b) => b.length - a.length)
      .map((some) => place(some, ties.filter(({ from }) => part.get(from) === part.get(some[0]!)), sizes)),
    loose: groups.filter((some) => some.length === 1).flat(),
  };
}
